# Software Requirements Specification: GhostWatch PH

Describes the system as built. The design is in the [Software Design Document](SDD.md).

## 1. Introduction

### 1.1 Purpose

This document states what GhostWatch PH does: who uses it, what each of them can do, and the
limits it keeps to.

### 1.2 Scope

GhostWatch PH is a website about the public works projects of the Department of Public Works and
Highways (DPWH) in the Philippines. It shows each project on a 3D map,
flags what is missing or inconsistent in its record, takes anonymous reports from the public, and
gives signed-in volunteers the tools to moderate reports and publish checked findings.

It does not decide that any project is a ghost project, and it never says that a person or a
company did something wrong.

### 1.3 Definitions

| Term | Meaning |
| --- | --- |
| Ghost project | A project that was funded but was never built, or was not built as recorded |
| Component | One part of a project's work, with its own location |
| Red flag | Something in a record that deserves a second look, found by a fixed rule |
| Finding | Something an AI model noticed, which counts only after an administrator accepts it |
| Watcher | A signed-in volunteer: a reviewer or an administrator |
| Contract ID | DPWH's identifier for a project |
| ABC | Approved Budget for the Contract: the highest price a bid may be |

## 2. Overall Description

### 2.1 Product Perspective

GhostWatch PH is a standalone web system. It takes project data from DPWH and from BetterGov.PH's
public copy of it, place boundaries from NAMRIA and PSA, and uses free AI model providers for
some reviews and for its guide.

### 2.2 Users

| User | Sign-in | What they come to do |
| --- | --- | --- |
| Visitor | None | See projects, send and follow reports, read published reports |
| Reviewer | Yes | Moderate citizen reports |
| Administrator | Yes | Everything a reviewer does, plus update projects and manage the team |

### 2.3 Operating Environment

A current web browser with WebGL, on a computer or a phone. No installation.

### 2.4 Constraints

- Only public or openly licensed data is used, and each record keeps its source and retrieval date.
- Citizen reports are personal data under the Data Privacy Act (RA 10173).
- AI never reads citizen reports.
- The system runs on free service tiers.

### 2.5 Assumptions and Dependencies

DPWH's public data service stays reachable. The free AI providers stay available; when none can
answer, the step is skipped and the system says so.

## 3. Functional Requirements

### 3.1 Map, Table and Search

| ID | The system shall |
| --- | --- |
| FR-1 | Show every project on a 3D map of the Philippines, with zoom steps from the whole country to a street |
| FR-2 | Group projects into hexagons when zoomed out and show one column for each component when zoomed in, taller the more kinds of red flag the project has |
| FR-3 | Mark a project "Worth a closer look" if it has any red flag and "Nothing unusual" if it has none |
| FR-4 | Keep components without coordinates off the map and list them under a "not pinned" badge for their area |
| FR-5 | Filter by category, region, band and red flag |
| FR-6 | Show the same projects in a sortable table: Contract ID, description, place, category, status, contract amount and number of red flags |
| FR-7 | Search for places and projects |
| FR-8 | Move the map to the visitor's location when asked |
| FR-9 | Keep the current view, filters and open project in the page address, so it can be shared |

### 3.2 Project Card

| ID | The system shall |
| --- | --- |
| FR-10 | Show a project's record: contractor, amounts, dates, status, components, bidders and source |
| FR-11 | Explain each of its red flags in plain words, without suggesting wrongdoing |
| FR-12 | Show the AI findings an administrator has accepted, with what each rests on |
| FR-13 | Let a visitor read and download the record as it was received, where one is kept |

### 3.3 Red Flags

| ID | The system shall flag a project when |
| --- | --- |
| FR-14 | It lists no components |
| FR-15 | A component has no coordinates |
| FR-16 | A component's coordinates are far out at sea, beyond any city's or municipality's waters |
| FR-17 | A component's province or region is blank |
| FR-18 | A component's province or region differs from where its coordinates are |
| FR-19 | A date is a stand-in for a missing one |
| FR-20 | The budget is zero |
| FR-21 | The completion date is before the start date, or the award date before the advertisement date |
| FR-22 | The winning price is above the ABC, or at or very near it |
| FR-23 | Only one bidder is listed |
| FR-24 | A field normally filled on a started project is empty |
| FR-25 | A recent started project has no photos |

### 3.4 Citizen Reports

| ID | The system shall |
| --- | --- |
| FR-26 | Accept a report without an account: a description, a pin inside the Philippines, and optionally a project |
| FR-27 | Accept JPEG and PNG photos, within size limits |
| FR-28 | Remove hidden data such as location and time from every photo before storing it |
| FR-29 | Give the reporter a tracking code, shown once, and suggest a project when one is clearly the best match |
| FR-30 | Show a report's status and history to whoever has its code |
| FR-31 | Limit how many reports one network can send |
| FR-32 | Publish a report only after a reviewer has edited and approved it |
| FR-33 | Show published reports in a feed and beside their project on the map |

### 3.5 Ghost, the Site's Guide

| ID | The system shall |
| --- | --- |
| FR-34 | Answer questions about projects and places, in the visitor's language |
| FR-35 | Operate the map when asked: find a place, filter, open a project, switch views, open the report form |
| FR-36 | Check the figures in a reply against the data and what the visitor said, and allow no words of accusation |
| FR-37 | Limit how many questions each visitor can ask |

### 3.6 Watcher Accounts

| ID | The system shall |
| --- | --- |
| FR-38 | Let anyone apply to be a watcher and check the application with a code |
| FR-39 | Let an administrator approve an application, which invites the person by email, or decline it with a reason |
| FR-40 | Sign watchers in with email and password, and reset a password by email |
| FR-41 | Let an administrator change a member's role or remove their access |

### 3.7 Moderation

| ID | The system shall |
| --- | --- |
| FR-42 | List reports waiting for review, and decided ones |
| FR-43 | Show a reviewer the report as sent, its photos and the candidate projects |
| FR-44 | Let the reviewer edit the text and place, choose which photos to publish, and set the project |
| FR-45 | Let the reviewer reject a report with a reason the reporter can read |

### 3.8 Updating Projects

These are for administrators.

| ID | The system shall |
| --- | --- |
| FR-46 | Fetch DPWH's records from the browser and list only new and changed ones, with what changed |
| FR-47 | Process a chosen project step by step and record each step, so an unfinished run can be resumed |
| FR-48 | Have AI review the record, a selection of photos, and the contract agreement, notice of award, notice to proceed and advertisement |
| FR-49 | Drop any finding whose field, value or quoted text is not really there |
| FR-50 | Accept an uploaded PDF or ZIP, within a size limit, for a document that cannot be fetched |
| FR-51 | Let the administrator accept or reject each finding, and publish only accepted ones |
| FR-52 | Add published projects to the map's files on a daily schedule |
| FR-53 | Keep an audit log of watcher actions, and a list of the API's errors |

## 4. External Interface Requirements

| Interface | Requirement |
| --- | --- |
| User | A web page that works on desktop and phone widths, in a dark theme by default and a light one |
| DPWH Transparency API | Read only, for project lists, records and photo lists |
| Document host | PDF links on `dcs.infrawatch.ph` only |
| AI providers | Groq and OpenRouter, free models |
| Email | Invitations and password resets |

## 5. Non-Functional Requirements

### 5.1 Security

- Private tables are not readable with the public key; only the API reaches them.
- The API checks the sign-in token and the watcher's role on every staff request.
- Tracking codes and network addresses are stored only as keyed hashes.

### 5.2 Privacy

- A report's original is visible only to watchers. Its photos cannot be edited in the system, so a
  photo that identifies a person is left unpublished.
- Error records do not copy the contents of the request that failed.
- A visitor's conversation with Ghost is not stored by GhostWatch PH. It is sent to a free AI
  provider, whose own data terms apply.

### 5.3 Performance

Most of the map is served as prepared static files. Only recently published items are read from the
database.

### 5.4 Reliability

If the AI models are unavailable, a run records the step as skipped and continues. A failed fetch
stops at the first answer that is not data.

### 5.5 Fairness

Red flags come from fixed rules that treat every record the same way. AI findings are published
only after a person accepts them.

## 6. Not Included

- A machine learning risk score
- Comparison between projects or contractors
- A single ranking that combines records, documents and reports
- Comments on reports
- A measured accuracy for the red flags
