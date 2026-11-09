"""A14: reading contract documents. Spec: docs/specs/A14-document-intelligence.md.

Fetch each flagged project's public documents politely, read their text (OCR for scans), ask a
free AI provider for the documents' own facts with the passages they come from, compare those
facts with the record by plain rules, and store the findings in Supabase for the map's cards.
"""
