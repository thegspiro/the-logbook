"""Evaluate an author's arithmetic formula without ``eval``.

Calculated-numeric knowledge-test questions carry a formula such as
``2 * C * (Q / 100) ** 2 * L / 100`` (friction loss) whose variables are drawn
at random for each attempt. The formula is written by a training officer, but
it is still text from a client, so it is parsed with :mod:`ast` and only a
whitelist of node types is ever evaluated: numbers, the named variables, the
arithmetic operators and a handful of pure math functions. Attribute access,
subscripts, comprehensions, lambdas, strings and every other name are refused
at parse time, and exponents are bounded so ``9 ** 9 ** 9`` cannot pin a
worker.
"""

from __future__ import annotations

import ast
import math
import operator
from typing import Callable, Mapping

MAX_FORMULA_LENGTH = 500
MAX_EXPONENT = 100
MAX_MAGNITUDE = 1e15

_BINARY: dict[type, Callable[[float, float], float]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY: dict[type, Callable[[float], float]] = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}


def _round(x: float, digits: float = 0) -> float:
    # Constants reach here as floats; round() wants an integer digit count.
    return float(round(x, int(digits)))


_FUNCTIONS: dict[str, Callable[..., float]] = {
    "abs": abs,
    "sqrt": math.sqrt,
    "min": min,
    "max": max,
    "round": _round,
    "floor": math.floor,
    "ceil": math.ceil,
    "log": math.log,
    "log10": math.log10,
    "exp": math.exp,
}
_CONSTANTS: dict[str, float] = {"pi": math.pi, "e": math.e}


class FormulaError(ValueError):
    """The formula is not allowed, or cannot be evaluated for these values."""


def _check(node: ast.AST, names: frozenset[str]) -> None:
    if isinstance(node, ast.Expression):
        _check(node.body, names)
    elif isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise FormulaError("Only numbers may appear in a formula")
    elif isinstance(node, ast.Name):
        if node.id not in names and node.id not in _CONSTANTS:
            raise FormulaError(f"Unknown name in formula: {node.id}")
    elif isinstance(node, ast.BinOp):
        if type(node.op) not in _BINARY:
            raise FormulaError("Operator not allowed in a formula")
        _check(node.left, names)
        _check(node.right, names)
    elif isinstance(node, ast.UnaryOp):
        if type(node.op) not in _UNARY:
            raise FormulaError("Operator not allowed in a formula")
        _check(node.operand, names)
    elif isinstance(node, ast.Call):
        if (
            not isinstance(node.func, ast.Name)
            or node.func.id not in _FUNCTIONS
            or node.keywords
        ):
            raise FormulaError("Function not allowed in a formula")
        if not 1 <= len(node.args) <= 4:
            raise FormulaError("Wrong number of arguments in a formula")
        for arg in node.args:
            _check(arg, names)
    else:
        raise FormulaError("Expression not allowed in a formula")


def parse_formula(formula: str, variables: frozenset[str] | set[str]) -> ast.Expression:
    """Parse and whitelist-check ``formula``; raise :class:`FormulaError`."""
    if not formula or len(formula) > MAX_FORMULA_LENGTH:
        raise FormulaError(f"A formula is 1 to {MAX_FORMULA_LENGTH} characters long")
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError as e:
        raise FormulaError("The formula is not valid arithmetic") from e
    _check(tree, frozenset(variables))
    return tree


def _eval(node: ast.AST, values: Mapping[str, float]) -> float:
    if isinstance(node, ast.Expression):
        return _eval(node.body, values)
    if isinstance(node, ast.Constant):
        if not isinstance(node.value, (int, float)) or isinstance(node.value, bool):
            raise FormulaError("Only numbers are allowed")
        return float(node.value)
    if isinstance(node, ast.Name):
        if node.id in values:
            return float(values[node.id])
        return _CONSTANTS[node.id]
    if isinstance(node, ast.UnaryOp):
        return _UNARY[type(node.op)](_eval(node.operand, values))
    if isinstance(node, ast.BinOp):
        left = _eval(node.left, values)
        right = _eval(node.right, values)
        if isinstance(node.op, ast.Pow) and abs(right) > MAX_EXPONENT:
            raise FormulaError("Exponent too large")
        result = _BINARY[type(node.op)](left, right)
    elif isinstance(node, ast.Call):
        func = node.func
        if not isinstance(func, ast.Name):  # pragma: no cover - _check refuses
            raise FormulaError("Function not allowed in a formula")
        args = [_eval(arg, values) for arg in node.args]
        result = _FUNCTIONS[func.id](*args)
    else:  # pragma: no cover - _check refuses everything else
        raise FormulaError("Expression not allowed in a formula")
    if isinstance(result, complex):
        raise FormulaError("The formula has no real result for these values")
    return _in_range(float(result))


def _in_range(result: float) -> float:
    if math.isnan(result) or math.isinf(result) or abs(result) > MAX_MAGNITUDE:
        raise FormulaError("The formula's result is out of range")
    return result


def evaluate_formula(formula: str, values: Mapping[str, float]) -> float:
    """Evaluate ``formula`` with ``values``; raise :class:`FormulaError`."""
    tree = parse_formula(formula, set(values))
    try:
        # Literals and unary results return before _eval's own check.
        return _in_range(_eval(tree, values))
    except FormulaError:
        raise
    except (ArithmeticError, ValueError, TypeError) as e:
        raise FormulaError("The formula cannot be evaluated for these values") from e
