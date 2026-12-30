/**
 * Return Items Modal
 *
 * Shows all items currently held by a member (permanent assignments,
 * active checkouts, and pool issuances) in a selectable list.
 * The quartermaster picks which items to return, sets the return
 * condition, and confirms — no barcode scanning required.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Modal } from './Modal';
import { Package, Check, AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { RETURN_CONDITION_OPTIONS } from '../constants/enums';
import {
  inventoryService,
  type UserInventoryResponse,
  type UserInventoryItem,
  type UserCheckoutItem,
  type UserIssuedItem,
} from '../services/api';
import { getErrorMessage } from '../utils/errorHandling';
import { formatDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { inventoryWord } from '../modules/inventory/utils/inventoryWords';
import { sizeLabel } from '../modules/inventory/types';
import toast from 'react-hot-toast';

// ── Types ──────────────────────────────────────────────────────────

type HeldItemKind = 'assignment' | 'checkout' | 'issuance';

interface HeldItem {
  kind: HeldItemKind;
  /** The record ID: assignment_id, checkout_id, or issuance_id */
  recordId: string;
  itemId: string;
  itemName: string;
  detail: string;
  /** For pool issuances: how many units were issued */
  quantityIssued?: number;
}

interface ReturnSelection {
  returnCondition: string;
  /** For pool issuances: how many to return (defaults to full qty) */
  quantityReturning: number;
}

interface ReturnResult {
  itemName: string;
  success: boolean;
  error?: string;
}

interface ReturnItemsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  memberName: string;
  /** Opens with this assignment, checkout or issuance already ticked. */
  selectedRecordId?: string | undefined;
  onComplete?: () => void;
}

// ── Condition options (shared from constants/enums) ──────────────────

const CONDITION_OPTIONS = RETURN_CONDITION_OPTIONS;

const newSelection = (item: HeldItem): ReturnSelection => ({
  returnCondition: 'good',
  quantityReturning: item.quantityIssued ?? 1,
});

// ── Component ──────────────────────────────────────────────────────

export const ReturnItemsModal: React.FC<ReturnItemsModalProps> = ({
  isOpen,
  onClose,
  userId,
  memberName,
  selectedRecordId,
  onComplete,
}) => {
  const tz = useTimezone();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [heldItems, setHeldItems] = useState<HeldItem[]>([]);

  // Map of recordId → selection state (only selected items appear here)
  const [selections, setSelections] = useState<Record<string, ReturnSelection>>({});
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<ReturnResult[] | null>(null);

  const loadSeqRef = useRef(0);

  // ── Load member inventory ─────────────────────────────────────

  const loadInventory = useCallback(async () => {
    if (!userId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    // Another member's items must not stay listed under this one's name.
    setHeldItems([]);

    try {
      const data: UserInventoryResponse = await inventoryService.getUserInventory(userId);
      if (seq !== loadSeqRef.current) return;

      const items: HeldItem[] = [];

      // Permanent assignments
      (data.permanent_assignments ?? []).forEach((a: UserInventoryItem) => {
        const details: string[] = [];
        if (a.serial_number) details.push(`SN: ${a.serial_number}`);
        if (a.asset_tag) details.push(`AT: ${a.asset_tag}`);
        details.push(`Condition: ${inventoryWord(a.condition)}`);
        items.push({
          kind: 'assignment',
          recordId: a.assignment_id,
          itemId: a.item_id,
          itemName: a.item_name,
          detail: details.join(' · '),
        });
      });

      // Active checkouts
      (data.active_checkouts ?? []).forEach((c: UserCheckoutItem) => {
        const details: string[] = [];
        details.push(`Checked out: ${formatDate(c.checked_out_at, tz)}`);
        if (c.is_overdue) details.push('Overdue');
        items.push({
          kind: 'checkout',
          recordId: c.checkout_id,
          itemId: c.item_id,
          itemName: c.item_name,
          detail: details.join(' · '),
        });
      });

      // Pool issuances
      (data.issued_items ?? []).forEach((i: UserIssuedItem) => {
        const details: string[] = [];
        details.push(`Qty: ${i.quantity_issued}`);
        if (i.size) details.push(`Size: ${sizeLabel(i.size)}`);
        details.push(`Issued: ${formatDate(i.issued_at, tz)}`);
        items.push({
          kind: 'issuance',
          recordId: i.issuance_id,
          itemId: i.item_id,
          itemName: i.item_name,
          detail: details.join(' · '),
          quantityIssued: i.quantity_issued,
        });
      });

      setHeldItems(items);
      const chosen = items.find((item) => item.recordId === selectedRecordId);
      if (chosen) setSelections({ [chosen.recordId]: newSelection(chosen) });
    } catch (err: unknown) {
      if (seq !== loadSeqRef.current) return;
      setError(getErrorMessage(err, 'Failed to load member inventory'));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [userId, tz, selectedRecordId]);

  useEffect(() => {
    if (isOpen) {
      void loadInventory();
      setSelections({});
      setResults(null);
    }
  }, [isOpen, loadInventory]);

  // ── Selection management ─────────────────────────────────────

  const toggleSelection = (item: HeldItem) => {
    setSelections((prev) => {
      const next = { ...prev };
      if (next[item.recordId]) {
        delete next[item.recordId];
      } else {
        next[item.recordId] = newSelection(item);
      }
      return next;
    });
  };

  const updateCondition = (recordId: string, condition: string) => {
    setSelections((prev) => ({
      ...prev,
      [recordId]: { ...(prev[recordId] ?? { returnCondition: '', quantityReturning: 0 }), returnCondition: condition },
    }));
  };

  const updateQuantity = (recordId: string, qty: number) => {
    setSelections((prev) => ({
      ...prev,
      [recordId]: { ...(prev[recordId] ?? { returnCondition: '', quantityReturning: 0 }), quantityReturning: qty },
    }));
  };

  const selectAll = () => {
    setSelections((prev) => {
      const next: Record<string, ReturnSelection> = {};
      heldItems.forEach((item) => {
        next[item.recordId] = prev[item.recordId] ?? newSelection(item);
      });
      return next;
    });
  };

  const deselectAll = () => {
    setSelections({});
  };

  const selectedCount = Object.keys(selections).length;

  // ── Submit returns ────────────────────────────────────────────

  const handleSubmit = async () => {
    if (selectedCount === 0) return;
    setSubmitting(true);

    const returnResults: ReturnResult[] = [];

    for (const item of heldItems) {
      const sel = selections[item.recordId];
      if (!sel) continue;

      try {
        if (item.kind === 'assignment') {
          await inventoryService.unassignItem(item.itemId, {
            return_condition: sel.returnCondition,
          });
        } else if (item.kind === 'checkout') {
          await inventoryService.checkInItem(item.recordId, sel.returnCondition);
        } else if (item.kind === 'issuance') {
          await inventoryService.returnToPool(item.recordId, {
            return_condition: sel.returnCondition,
            quantity_returned: sel.quantityReturning,
          });
        }

        returnResults.push({ itemName: item.itemName, success: true });
      } catch (err: unknown) {
        returnResults.push({
          itemName: item.itemName,
          success: false,
          error: getErrorMessage(err, 'Return failed'),
        });
      }
    }

    setResults(returnResults);
    setSubmitting(false);

    const successCount = returnResults.filter((r) => r.success).length;
    if (successCount > 0) {
      toast.success(`Returned ${successCount} item${successCount !== 1 ? 's' : ''}`);
      onComplete?.();
    }
  };

  // ── Render ────────────────────────────────────────────────────

  const showResults = results !== null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Return Items" size="lg">
      <div className="space-y-4">
        {/* Member info */}
        <div className="bg-theme-surface-secondary flex items-center gap-3 rounded-lg p-3">
          <RotateCcw className="text-theme-text-muted h-5 w-5" />
          <div>
            <span className="text-theme-text-muted text-sm">Returning from:</span>
            <span className="text-theme-text-primary ml-2 font-medium">{memberName}</span>
          </div>
        </div>

        {/* Loading */}
        {loading && (
          <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted mr-2 h-6 w-6 animate-spin" />
            <span className="text-theme-text-muted text-sm">Loading inventory...</span>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-900/20">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
            <button type="button" className="btn-secondary btn-sm ml-auto" onClick={() => void loadInventory()}>
              Try again
            </button>
          </div>
        )}

        {/* Results view */}
        {showResults ? (
          <div className="space-y-3">
            {/* Summary counts */}
            {(() => {
              const successCount = results.filter((r) => r.success).length;
              const failCount = results.length - successCount;
              return (
                <div className="flex items-center gap-3">
                  <h4 className="text-theme-text-primary font-medium">Results</h4>
                  <span className="rounded-full border border-green-500/30 bg-green-500/10 px-2 py-0.5 text-xs text-green-800 dark:text-green-400">
                    {successCount} returned
                  </span>
                  {failCount > 0 && (
                    <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                      {failCount} failed
                    </span>
                  )}
                </div>
              );
            })()}
            {/* Failed items first, then successes */}
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {[...results]
                .sort((a, b) => Number(a.success) - Number(b.success))
                .map((r, i) => (
                  <div
                    key={i}
                    className={`flex items-center justify-between rounded-lg border p-3 ${
                      r.success
                        ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20'
                        : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {r.success ? (
                        <Check className="h-4 w-4 text-green-700 dark:text-green-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                      )}
                      <div>
                        <p className="text-theme-text-primary text-sm font-medium">{r.itemName}</p>
                        {!r.success && <p className="text-xs font-medium text-red-600 dark:text-red-400">{r.error}</p>}
                      </div>
                    </div>
                    <span
                      className={`text-xs ${r.success ? 'text-theme-text-muted' : 'font-medium text-red-600 dark:text-red-400'}`}
                    >
                      {r.success ? 'Returned' : 'Failed'}
                    </span>
                  </div>
                ))}
            </div>
            <div className="flex justify-end">
              <button onClick={onClose} className="btn-primary">
                Done
              </button>
            </div>
          </div>
        ) : (
          !loading &&
          !error && (
            <>
              {/* Empty state */}
              {heldItems.length === 0 ? (
                <div className="py-8 text-center">
                  <Package className="text-theme-text-muted mx-auto mb-2 h-10 w-10" />
                  <p className="text-theme-text-muted text-sm">This member has no items to return.</p>
                </div>
              ) : (
                <>
                  {/* Select all / deselect all */}
                  <div className="flex items-center justify-between">
                    <span className="text-theme-text-secondary text-sm">
                      {selectedCount} of {heldItems.length} selected
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={selectAll}
                        className="text-xs font-medium text-emerald-700 hover:text-emerald-700 dark:text-emerald-600"
                      >
                        Select All
                      </button>
                      {selectedCount > 0 && (
                        <button
                          onClick={deselectAll}
                          className="text-theme-text-muted hover:text-theme-text-primary text-xs font-medium"
                        >
                          Deselect All
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Item list */}
                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {heldItems.map((item) => {
                      const isSelected = !!selections[item.recordId];
                      const sel = selections[item.recordId];
                      const kindLabel =
                        item.kind === 'assignment'
                          ? 'Assigned'
                          : item.kind === 'checkout'
                            ? 'Checked Out'
                            : 'Issued (Pool)';
                      const kindColor =
                        item.kind === 'assignment'
                          ? 'text-blue-700 dark:text-blue-400'
                          : item.kind === 'checkout'
                            ? 'text-yellow-700 dark:text-yellow-400'
                            : 'text-purple-700 dark:text-purple-400';

                      return (
                        <div
                          key={item.recordId}
                          className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                            isSelected
                              ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-900/10'
                              : 'border-theme-surface-border bg-theme-surface hover:bg-theme-surface-secondary'
                          }`}
                          onClick={() => toggleSelection(item)}
                        >
                          <div className="flex items-start gap-3">
                            {/* A real checkbox, so the row can be chosen from the keyboard
                                and is announced; the row's own click is a mouse shortcut. */}
                            <div className="pt-0.5">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelection(item)}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Return ${item.itemName} (${kindLabel})`}
                                className="form-checkbox"
                              />
                            </div>

                            {/* Item info */}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="text-theme-text-primary truncate text-sm font-medium">{item.itemName}</p>
                                <span className={`text-xs font-medium ${kindColor}`}>{kindLabel}</span>
                              </div>
                              <p className="text-theme-text-muted mt-0.5 text-xs">{item.detail}</p>
                            </div>
                          </div>

                          {/* Return options (only when selected) */}
                          {isSelected && sel && (
                            <div
                              className="border-theme-surface-border mt-3 flex flex-wrap items-center gap-3 border-t pt-3"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Condition */}
                              <div className="flex items-center gap-2">
                                <span className="text-theme-text-muted text-xs">Condition:</span>
                                <select
                                  value={sel.returnCondition}
                                  onChange={(e) => updateCondition(item.recordId, e.target.value)}
                                  aria-label={`Return condition for ${item.itemName}`}
                                  className="form-input-sm text-xs"
                                >
                                  {CONDITION_OPTIONS.map((c) => (
                                    <option key={c.value} value={c.value}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {/* Quantity (pool items only) */}
                              {item.kind === 'issuance' && item.quantityIssued && item.quantityIssued > 1 && (
                                <div className="flex items-center gap-2">
                                  <span className="text-theme-text-muted text-xs">Return qty:</span>
                                  <input
                                    inputMode="numeric"
                                    type="number"
                                    min={1}
                                    max={item.quantityIssued}
                                    value={sel.quantityReturning}
                                    onChange={(e) =>
                                      updateQuantity(
                                        item.recordId,
                                        Math.min(item.quantityIssued ?? 1, Math.max(1, parseInt(e.target.value) || 1))
                                      )
                                    }
                                    aria-label={`Return quantity for ${item.itemName}`}
                                    className="form-input-sm w-16 text-center text-xs"
                                  />
                                  <span className="text-theme-text-muted text-xs">of {item.quantityIssued}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Submit */}
                  {selectedCount > 0 && (
                    <div className="border-theme-surface-border flex justify-end gap-3 border-t pt-2">
                      <button onClick={onClose} className="btn-secondary text-sm">
                        Cancel
                      </button>
                      <button
                        onClick={() => {
                          void handleSubmit();
                        }}
                        disabled={submitting}
                        className="btn-primary flex items-center gap-2 text-sm"
                      >
                        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                        Return {selectedCount} Item{selectedCount !== 1 ? 's' : ''}
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )
        )}
      </div>
    </Modal>
  );
};
