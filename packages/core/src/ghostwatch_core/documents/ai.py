"""Our own provider chain (spec decisions 3 and 4; ADR 0027): free models only, tried in order.
On a limit, an error, a time-out, or an answer that isn't the JSON asked for, the next model is
tried; when every one fails, the caller abstains. Only providers that neither keep nor train on
what they are sent (the documents say ai-train=no): Groq, then OpenRouter's free models with
providers that collect data excluded."""

import json
import time
from dataclasses import dataclass, field

import httpx

ENDPOINTS = {
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
}

# Looked up 2026-11-09 (hard rule 8): Groq's and OpenRouter's current free models that return JSON.
CHAIN = (
    ("groq", "openai/gpt-oss-120b"),
    ("groq", "openai/gpt-oss-20b"),
    ("groq", "qwen/qwen3.8-27b"),
    ("openrouter", "google/gemma-4-31b-it:free"),
    ("openrouter", "nvidia/nemotron-3.5-super-vl:free"),
)

TIMEOUT = 90
DAY = 24 * 3600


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

    def _rest(
        self, model: tuple[str, str], response: httpx.Response | None, default: float
    ) -> None:
        wait = default
        if response is not None:
            try:
                wait = float(response.headers.get("retry-after", default))
            except ValueError:
                pass
        self.resting[model] = time.monotonic() + wait

    def ask(self, system: str, user: str) -> tuple[dict, str]:
        """(the JSON answer, "provider/model" that gave it)."""
        for model in self.models:
            provider, name = model
            if self.resting.get(model, 0) > time.monotonic():
                continue
            url = ENDPOINTS[provider]
            key = self.keys.get(provider)
            if not key:
                self.resting[model] = time.monotonic() + DAY
                continue
            body: dict = {
                "model": name,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "temperature": 0,
                "response_format": {"type": "json_object"},
            }
            if provider == "openrouter":
                # Only providers that don't collect data; free models only, never paid fallbacks.
                body["provider"] = {"data_collection": "deny", "allow_fallbacks": True}
            try:
                response = self.client.post(
                    url, json=body, headers={"Authorization": f"Bearer {key}"}
                )
            except httpx.HTTPError as error:
                self.log.append(f"{provider}/{name}: {type(error).__name__}")
                continue
            if response.status_code == 429:
                self.log.append(f"{provider}/{name}: limit")
                self._rest(model, response, 60)
                continue
            if response.status_code in (401, 402, 403):
                self.log.append(f"{provider}/{name}: refused ({response.status_code})")
                self.resting[model] = time.monotonic() + DAY
                continue
            if response.status_code != 200:
                self.log.append(f"{provider}/{name}: {response.status_code}")
                continue
            try:
                content = response.json()["choices"][0]["message"]["content"]
                answer = json.loads(_strip_fence(content))
            except (KeyError, IndexError, TypeError, ValueError):
                self.log.append(f"{provider}/{name}: not JSON")
                continue
            if isinstance(answer, dict):
                return answer, f"{provider}/{name}"
            self.log.append(f"{provider}/{name}: not an object")
        raise AllBusy("; ".join(self.log[-len(self.models) :]))


def _strip_fence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    return text
