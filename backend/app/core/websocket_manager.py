"""
WebSocket Connection Manager

Manages WebSocket connections per organization with Redis pub/sub
for broadcasting inventory change events to connected clients.
"""

import asyncio
import json
import time
from typing import Dict, Optional, Set

from fastapi import WebSocket
from loguru import logger
from redis.asyncio.client import PubSub

from app.core.cache import cache_manager

# How long a worker waits before reading again after Redis drops the connection.
LISTENER_RETRY_SECONDS = 1.0


class ConnectionManager:
    """
    Manages WebSocket connections grouped by organization.

    Uses Redis pub/sub so that events published by any backend worker
    reach every connected client in the same organization.
    """

    # Bound the number of live sockets a single org may hold so one
    # authenticated tenant cannot exhaust worker memory by opening connections
    # in a loop (the registry is otherwise only reaped for dead sockets).
    MAX_CONNECTIONS_PER_ORG = 200

    def __init__(self):
        self._connections: Dict[str, Set[WebSocket]] = {}
        self._pubsub: Optional[PubSub] = None
        self._listener_task: Optional[asyncio.Task] = None

    async def connect(self, websocket: WebSocket, organization_id: str) -> bool:
        """Register a socket for an org. Returns False (and closes the socket)
        if the org is at its connection cap, so the caller stops."""
        try:
            if websocket.client_state.name == "CONNECTING":
                await websocket.accept()
        except AttributeError:
            pass
        existing = self._connections.get(organization_id)
        if existing is not None and len(existing) >= self.MAX_CONNECTIONS_PER_ORG:
            logger.warning(
                f"WS connection cap ({self.MAX_CONNECTIONS_PER_ORG}) reached for "
                f"org={organization_id}; rejecting connection"
            )
            try:
                await websocket.close(code=1013)  # 1013 = try again later
            except Exception:
                pass
            return False
        if organization_id not in self._connections:
            self._connections[organization_id] = set()
        self._connections[organization_id].add(websocket)
        logger.debug(
            f"WS connected: org={organization_id}, total={len(self._connections[organization_id])}"
        )
        return True

    def disconnect(self, websocket: WebSocket, organization_id: str):
        if organization_id in self._connections:
            self._connections[organization_id].discard(websocket)
            if not self._connections[organization_id]:
                del self._connections[organization_id]
        logger.debug(f"WS disconnected: org={organization_id}")

    async def broadcast_to_org(self, organization_id: str, message: dict):
        """Send a message to all connections in an organization."""
        connections = self._connections.get(organization_id, set())
        if not connections:
            return

        dead: list[WebSocket] = []
        data = json.dumps(message)
        # Snapshot the set to avoid RuntimeError if disconnect() is called
        # by another coroutine during an await in the loop body.
        for ws in list(connections):
            try:
                await ws.send_text(data)
            except Exception:
                dead.append(ws)

        for ws in dead:
            self.disconnect(ws, organization_id)

    async def cleanup_dead_connections(self) -> int:
        """Remove WebSocket connections whose client state is DISCONNECTED.

        Returns the number of connections removed.  Should be called
        periodically (e.g. every 60 seconds) to prevent memory leaks
        from clients that closed without a proper close frame.
        """
        removed = 0
        for org_id in list(self._connections):
            dead: list[WebSocket] = []
            for ws in self._connections[org_id]:
                # Starlette sets client_state to DISCONNECTED after close
                try:
                    if ws.client_state.name == "DISCONNECTED":
                        dead.append(ws)
                except Exception:
                    dead.append(ws)
            for ws in dead:
                self.disconnect(ws, org_id)
                removed += 1
        if removed:
            logger.debug(f"WS cleanup: removed {removed} dead connection(s)")
        return removed

    async def publish_event(self, organization_id: str, event: dict):
        """
        Publish an inventory event via Redis pub/sub.

        If Redis is unavailable, falls back to direct local broadcast.
        """
        message = {"org_id": organization_id, **event}

        if cache_manager.is_connected and cache_manager.redis_client:
            try:
                channel = f"inventory_events:{organization_id}"
                await cache_manager.redis_client.publish(channel, json.dumps(message))
                return
            except Exception as e:
                logger.warning(
                    f"Redis publish failed, falling back to local broadcast: {e}"
                )

        # Fallback: broadcast locally
        await self.broadcast_to_org(organization_id, event)

    async def start_listener(self):
        """Start the Redis pub/sub listener for inventory events."""
        if not cache_manager.is_connected or not cache_manager.redis_client:
            logger.info("Redis unavailable — WebSocket events will be local-only")
            return

        try:
            pubsub = cache_manager.redis_client.pubsub()
            self._pubsub = pubsub
            await pubsub.psubscribe("inventory_events:*")
            self._listener_task = asyncio.create_task(self._listen())
            logger.info("WebSocket Redis pub/sub listener started")
        except Exception as e:
            logger.warning(f"Failed to start Redis pub/sub listener: {e}")

    async def _listen(self):
        """Background task that reads from Redis pub/sub and broadcasts."""
        last_cleanup = time.monotonic()
        pubsub = self._pubsub
        if pubsub is None:
            raise RuntimeError("listener started before subscribing")
        while True:
            try:
                message = await pubsub.get_message(
                    ignore_subscribe_messages=True,
                    timeout=1.0,
                )
                if message and message["type"] == "pmessage":
                    try:
                        data = json.loads(message["data"])
                        org_id = data.pop("org_id", None)
                        if org_id:
                            await self.broadcast_to_org(org_id, data)
                    except (json.JSONDecodeError, KeyError):
                        pass
                else:
                    await asyncio.sleep(0.1)

                # Periodically clean up dead connections (every 60 seconds)
                now = time.monotonic()
                if now - last_cleanup >= 60:
                    last_cleanup = now
                    await self.cleanup_dead_connections()
            except asyncio.CancelledError:
                return
            except Exception as e:
                # The next read reconnects and subscribes again, so one dropped
                # connection must not end the task.
                logger.warning(f"Redis pub/sub listener error: {e}")
                await asyncio.sleep(LISTENER_RETRY_SECONDS)

    async def stop_listener(self):
        """Stop the Redis pub/sub listener."""
        if self._listener_task:
            self._listener_task.cancel()
            try:
                await self._listener_task
            except asyncio.CancelledError:
                pass
        if self._pubsub:
            try:
                await self._pubsub.punsubscribe()
                await self._pubsub.aclose()
            except Exception:
                pass
        logger.info("WebSocket pub/sub listener stopped")


# Global instance
ws_manager = ConnectionManager()
