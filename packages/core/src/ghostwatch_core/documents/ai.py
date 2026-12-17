"""Our own provider chain: free models only, tried in order.
On a limit, an error, a time-out, or an answer that isn't the JSON asked for, the next model is
tried; when every one fails, the caller abstains. Any free model may answer, whoever serves it:
Groq, then OpenRouter's free models."""

import contextlib
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import httpx

ENDPOINTS = {
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
}

# Groq's models, then every free text model on OpenRouter that answered when probed on 2026-12-01.
CHAIN = (
    ("groq", "openai/gpt-oss-120b"),
    ("groq", "openai/gpt-oss-20b"),
    ("groq", "qwen/qwen3.8-27b"),
    ("openrouter", "baidu/ernie-5.5-flash-preview:free"),
    ("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free"),
    ("openrouter", "recursive/flint-v1.0:free"),
    ("openrouter", "google/gemma-4-31b-it:free"),
    ("openrouter", "google/gemma-4-26b-a4b-it:free"),
    ("openrouter", "nvidia/nemotron-3.5-super-vl:free"),
)

TIMEOUT = 90
DAY = 24 * 3600
# How long a model rests after failing, so one slow or broken model isn't tried again by every
# document in turn. A limit (429) rests as long as the provider says (60 s if it doesn't).
AFTER_TIMEOUT = 300
AFTER_SERVER_ERROR = 300
AFTER_NOT_FOUND = 3600
AFTER_NOT_JSON = 120


class AllBusy(RuntimeError):
    """No model in the chain can answer now (limits or failures): abstain, stop for the day."""


@dataclass
class Chain:
    # provider -> API key (GROQ_API_KEY, OPENROUTER_API_KEY in .env); a provider without one is skipped
    keys: dict[str, str] = field(default_factory=dict)
    models: tuple[tuple[str, str], ...] = CHAIN
    # model -> the time it may be tried again (after a limit or a refused key)
    resting: dict[tuple[str, str], float] = field(default_factory=dict)
    client: httpx.Client = field(default_factory=lambda: httpx.Client(timeout=TIMEOUT))
    log: list[str] = field(default_factory=list)
    # When every model is resting but one is free again within this many seconds, wait for it
    # instead of giving up (Ghost: a short wait beats "busy"; the document check doesn't wait).
    patience: float = 0

    def _rest(
        self, model: tuple[str, str], response: httpx.Response | None, default: float
    ) -> None:
        wait = default
        if response is not None:
            with contextlib.suppress(ValueError):
                wait = float(response.headers.get("retry-after", default))
        self.resting[model] = time.monotonic() + wait

    def ask(self, system: str, user: str) -> tuple[dict, str]:
        """(the JSON answer, "provider/model" that gave it)."""

        def parse(message: dict) -> dict:
            answer = json.loads(_strip_fence(message.get("content") or ""))
            if not isinstance(answer, dict):
                raise TypeError("not an object")
            return answer

        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        return self._first(
            {"messages": messages, "temperature": 0, "response_format": {"type": "json_object"}},
            parse,
        )

    def look(self, system: str, text: str, pictures: list[bytes]) -> tuple[dict, str]:
        """A vision model's JSON answer about `pictures`, PNG or JPEG (the photo review): (the
        answer, "provider/model")."""
        import base64

        content: list[dict] = [{"type": "text", "text": text}]
        for picture in pictures:
            encoded = base64.b64encode(picture).decode("ascii")
            kind = "jpeg" if picture.startswith(b"\xff\xd8") else "png"
            content.append(
                {"type": "image_url", "image_url": {"url": f"data:image/{kind};base64,{encoded}"}}
            )

        def parse(message: dict) -> dict:
            answer = json.loads(_strip_fence(message.get("content") or ""))
            if not isinstance(answer, dict):
                raise TypeError("not an object")
            return answer

        messages = [{"role": "system", "content": system}, {"role": "user", "content": content}]
        return self._first({"messages": messages, "temperature": 0}, parse)

    def chat(
        self, messages: list[dict], tools: list[dict], *, answer_now: bool = False
    ) -> "ChatReply":
        """One step of a conversation with tools (Ghost): the model either calls tools
        or answers (`answer_now`: it must answer, no tools). `messages` and `tools` are in the
        providers' shared (OpenAI) format."""

        def parse(message: dict) -> tuple[str | None, list[dict]]:
            calls = []
            for call in message.get("tool_calls") or []:
                arguments = json.loads(call["function"].get("arguments") or "{}")
                if not isinstance(arguments, dict):
                    raise TypeError("tool arguments not an object")
                calls.append(
                    {"id": call["id"], "name": call["function"]["name"], "arguments": arguments}
                )
            content = (message.get("content") or "").strip() or None
            if not calls and not content:
                raise ValueError("empty")
            return content, calls

        choice = "none" if answer_now else "auto"
        (content, calls), model = self._first(
            {"messages": messages, "tools": tools, "tool_choice": choice, "temperature": 0.2},
            parse,
        )
        if answer_now and calls:
            raise AllBusy(f"{model}: asked for tools when told to answer")
        return ChatReply(content=None if calls else content, tool_calls=calls, model=model)

    def _first(self, request: dict, parse: Callable[[dict], Any]) -> tuple[Any, str]:
        """Each model in turn, skipping resting ones, until one gives an answer `parse` accepts:
        (that answer, "provider/model"). AllBusy when none does, after waiting (up to
        `patience` seconds) for the first resting model that is free again soon enough."""
        try:
            return self._try_each(request, parse)
        except AllBusy:
            soonest = min(
                (until for model, until in self.resting.items() if model in self.models),
                default=None,
            )
            wait = None if soonest is None else soonest - time.monotonic()
            if wait is None or wait > self.patience:
                raise
            time.sleep(max(wait, 0) + 0.2)
            return self._try_each(request, parse)

    def _try_each(self, request: dict, parse: Callable[[dict], Any]) -> tuple[Any, str]:
        why: list[str] = []  # what became of each model this time, for the AllBusy message

        def note(model: tuple[str, str], reason: str, started: float | None = None) -> None:
            line = f"{model[0]}/{model[1]}: {reason}"
            why.append(line)
            self.log.append(line if started is None else f"{line} (after {_since(started)})")

        for model in self.models:
            provider, name = model
            if self.resting.get(model, 0) > time.monotonic():
                why.append(f"{provider}/{name}: resting after an earlier limit or refusal")
                continue
            key = self.keys.get(provider)
            if not key:
                self.resting[model] = time.monotonic() + DAY
                why.append(f"{provider}/{name}: no key")
                continue
            body: dict = {"model": name, **request}
            started = time.monotonic()
            try:
                response = self.client.post(
                    ENDPOINTS[provider], json=body, headers={"Authorization": f"Bearer {key}"}
                )
            except httpx.HTTPError as error:
                note(model, type(error).__name__, started)
                if isinstance(error, httpx.TimeoutException):
                    self._rest(model, None, AFTER_TIMEOUT)
                continue
            if response.status_code == 429:
                note(model, "limit", started)
                self._rest(model, response, 60)
                continue
            if response.status_code in (401, 402, 403):
                note(model, f"refused ({response.status_code})")
                self.resting[model] = time.monotonic() + DAY
                continue
            if response.status_code != 200:
                note(model, str(response.status_code), started)
                if response.status_code == 404:
                    self._rest(model, None, AFTER_NOT_FOUND)
                elif response.status_code >= 500:
                    self._rest(model, None, AFTER_SERVER_ERROR)
                continue
            try:
                answer = parse(response.json()["choices"][0]["message"])
            except (KeyError, IndexError, TypeError, ValueError) as error:
                not_json = isinstance(error, json.JSONDecodeError)
                note(model, "not JSON" if not_json else str(error) or "unreadable", started)
                if not_json:
                    self._rest(model, None, AFTER_NOT_JSON)
                continue
            self.log.append(f"{provider}/{name}: answered in {_since(started)}")
            return answer, f"{provider}/{name}"
        raise AllBusy("; ".join(why))


def _since(started: float) -> str:
    return f"{time.monotonic() - started:.1f} s"


@dataclass(frozen=True)
class ChatReply:
    """A conversation step: an answer, or the tools the model wants called (then no answer)."""

    content: str | None
    tool_calls: list[dict]  # [{"id", "name", "arguments": {...}}]
    model: str  # "provider/model"


def _strip_fence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    return text
