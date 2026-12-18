"""
Service Layer

Business logic services for the application.

Import each service from its own module (``from app.services.user_service
import UserService``). The package deliberately re-exports nothing: an eager
import here runs on every ``app.services.<x>`` import, and a schema that
imports a service would then re-enter a half-initialised schema module.
"""
