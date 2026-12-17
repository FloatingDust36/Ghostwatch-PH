"""The runner: every kind of step, on one run state."""

from ghostwatch_api.runs.document_steps import DocumentSteps
from ghostwatch_api.runs.record_steps import RecordSteps


class Runner(RecordSteps, DocumentSteps):
    """Takes a run through its steps. Tests swap `chain`, `vision` and `fetcher` for stand-ins."""
