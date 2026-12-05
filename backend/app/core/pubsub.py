"""In-process publish/subscribe used to push live events to WebSocket clients.

Single-instance only (fits the free deployment). For several backend instances,
replace with Redis pub/sub behind the same two functions.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict

_subscribers: dict[str, set[asyncio.Queue]] = defaultdict(set)


def subscribe(channel: str) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=1000)
    _subscribers[channel].add(q)
    return q


def unsubscribe(channel: str, q: asyncio.Queue) -> None:
    subs = _subscribers.get(channel)
    if subs:
        subs.discard(q)
        if not subs:
            _subscribers.pop(channel, None)


def publish(channel: str, event: dict) -> None:
    for q in list(_subscribers.get(channel, ())):
        try:
            q.put_nowait(event)
        except asyncio.QueueFull:
            pass  # slow consumer: drop rather than block the producer
