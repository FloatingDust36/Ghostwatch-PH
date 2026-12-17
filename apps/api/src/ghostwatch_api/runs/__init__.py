"""Running a project, one step per request, driven by an administrator's open page. The page takes
the next run, then asks what to do next until the run is finished:

- *record*: the ledger's checks on the imported record, or the record as the map has it;
- *review*: the AI's review of the whole record, beyond the rules' checks;
- *photos*: DPWH's photos of the project, loaded by the page and reviewed by a vision model;
- *document*: each linked document, reviewed by a vision model from its pages and their
  text. A scan is answered with its page count; the page asks for each page as a
  picture, reads it with OCR in the browser, and sends the text back;
- *finish*: the draft card.

Every step is recorded in Supabase as it finishes (the live trail), with the run's progress, so
any administrator's page can carry on a run left halfway.
"""

from ghostwatch_api.runs.routes import add_run_routes
from ghostwatch_api.runs.runner import Runner

__all__ = ["Runner", "add_run_routes"]
