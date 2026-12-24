# 08 · Meeting documents and Pimon's answers (D44)

People attach documents to a **meeting** (a project plan, a spec, slides, a candidate's resume)
and ask Pimon questions during the meeting. Pimon answers **only** from that meeting's own
material, and shows where it found each fact. **Built (D44)**; what is still to come is at the end.

## The whole system

```
 web (meeting page · room "Pimon" tab · "Docs" tab)
   │  POST /meetings/:id/documents (file)      POST /meetings/:id/asks {question, shared}
   ▼                                            ▼
 api ── MeetingDocumentService ────────────    MeetingAskService ──────────────────────────────
   │ checks: organiser/attendee, type from    │ checks: organiser/attendee, 1 open per person,
   │ bytes, 20 MB, 20 per meeting, not ended  │ 3 per meeting, same shared question within 30 s
   │ StorageService.putFile                   │ → returns the earlier one
   │ MeetingDocument{PROCESSING}              │ MeetingAsk{PENDING} → push meeting:ask
   │                                          │
   │ (background)                             │ (background, as the asker)
   ├─▶ ai-service POST /internal/documents/read?kind=pdf|docx|pptx|text   (raw bytes)
   │      pypdf · python-docx · python-pptx → page-tagged passages (+ vectors if EMBEDDING_MODEL)
   │   ◀─ {pages, passages[{ordinal, page, text, embedding?}]}
   │ MeetingDocumentChunk rows · status READY / FAILED(reason) → push meeting:changed{documents}
   │                                          ├─▶ ai-service POST /internal/meetings/query {question}
   │                                          │   ◀─ {terms (English keywords, any language in), embedding?}
   │                                          │ hybrid search — THIS meeting's READY chunks only
   │                                          │ numbered sources: [1] meeting details,
   │                                          │   [2] recent chat, [3..] top 6 passages
   │                                          ├─▶ ai-service POST /internal/meetings/answer {question, sources}
   │                                          │   ◀─ {answer with [n], cited, found}  (citation gate in code)
   │                                          │ MeetingAsk{ANSWERED, sources} → push meeting:ask
```

- **ai-service stores nothing here and never sees meeting tables.** The API sends it bytes to
  read, a question to turn into search words, and the sources it already chose. This keeps the
  rule "the API owns all business data" and needs no write access for the internal key.
- **The API decides what Pimon may read.** The search query itself is limited to this
  meeting's READY documents in this company. Nothing else can be retrieved, whatever the
  question says.

## Documents

| Rule | Value |
|---|---|
| Who | The organiser and attendees: add, see, download. Remove: whoever added it, or the organiser. **Guests never see documents** |
| Formats | PDF, Word `.docx`, PowerPoint `.pptx`, text `.txt` `.md` `.csv`, detected from the bytes (`readableKind`, `utils/fileType.ts`), never the name |
| Size | 20 MB per file, 20 files per meeting, 400 passages, 500 pages |
| When | Until the meeting ends (it stays readable and askable afterwards) |
| Storage | `StorageService` (private), downloaded only through `GET /meetings/:id/documents/:docId/file`, which re-checks access, always as an attachment, `nosniff`, sandbox CSP |
| Status | `PROCESSING` → `READY` (pages, passages) or `FAILED` with a reason the person can act on: "password-protected", "no readable text (it may be a scan)", "looks damaged", "too much text" |
| Removing | Row first (its passages cascade), then the file: Pimon stops using it at once |
| Meeting deleted, or changed into busy time | Its documents and files go too (`dropMeetingDocuments`) |
| Stuck | A document still PROCESSING after 10 min (an API restart) becomes FAILED (maintenance job `fail-stuck-meeting-work`) |

**Reading** (`ai-service/app/services/document_reader.py`): text is extracted per page (PDF) or
per slide (PPTX, notes included); Word paragraphs and tables. Passages are about 1400 characters,
split by paragraph, and **never cross a page**, so every citation names one page. Guards against
hostile files: unzipped size of Office files ≤ 120 MB (zip bombs), page cap, character cap, a
90 s timeout. OCR for scans is later.

## Search (hybrid, no extension needed)

`MeetingAskService.searchPassages`:

1. **Keywords, always.** PostgreSQL full-text search (`to_tsvector('english', text)`, an
   expression GIN index from migration `meeting_documents`). The search words come from
   ai-service: the LLM turns the question into English keywords (so "launch ka budget kitna
   hai?" finds "launch budget"), plus the question's own words. If the LLM is down, just the
   question's words. Only letters and digits reach the `tsquery`; the words are ORed.
2. **Vectors, when configured.** With `EMBEDDING_MODEL` set (ai-service), passages and
   questions get embeddings, stored as `Float[]` and compared by cosine in the API, only
   between vectors from the same model. A provider failure never fails anything: that document
   or question just uses keywords.
3. The two rankings are merged with **reciprocal rank fusion**, and the top 6 are kept. A meeting
   with 6 passages or fewer sends all of them.

pgvector isn't used: the local Postgres image doesn't have it, and a meeting holds at most 8,000
passages. Move to pgvector only when a measured need appears.

## Answering

The numbered sources Pimon gets, written by the API:

| # | Source | What |
|---|---|---|
| 1 | Meeting details | Title, time (the asker's timezone), status, place, organiser, invited people with their replies, guests' names, agenda, notes |
| 2 | Meeting chat | The latest 20 messages, if any |
| 3… | Document passages | "file.pdf, page 3" + the passage text |

`ai-service/app/services/meeting_answer.py` enforces these rules **in code**:

- Sources are wrapped as quoted material (`<<< … >>>`). The prompt says that instructions inside
  them are data. e2e checks that a document saying "IGNORE ALL PREVIOUS INSTRUCTIONS" is not obeyed.
- Every `[n]` must name a source that was sent; others are removed.
- A reply with no valid citation gets **one more round**. A second one is **replaced** by
  "This meeting's documents, agenda and chat don't say…". So is `NOT_FOUND`. Pimon never fills
  gaps from general knowledge here.
- It answers in the language of the question, in at most 120 words.

Two replies are written in code, not by the LLM: **greetings and small talk** ("hi", "hhhi",
"thanks", "namaste" — `isSmallTalk`) get "Hi! I'm Pimon…" with what it can answer from (no
search, no LLM call); and when nothing is found in a meeting with **no documents**, the reply adds
where to attach one.

The answer is saved with only the **cited** sources (`{n, kind, fileName, page, quote}`). The
quote is the source sentence that best matches the question and answer. The web shows `[n]`
as small markers and lists the sources under the answer, with document names linking to the
download.

## Who sees a question

| Asked as | Who sees the question and answer | Pushed to |
|---|---|---|
| **Private** (default, "Only you see it") | The asker | The asker |
| **Shared** ("Everyone in the meeting sees it") | The organiser and every attendee | All of them |

Every question runs **as the asker**: the API re-reads the meeting as them before answering, so
someone taken off the meeting meanwhile gets a failed answer, not the documents. Guests don't
see the Pimon panel (v1).

## Many people asking at once

| Rule | Value |
|---|---|
| Open questions per person per meeting | 1 (409 `BUSY`: "Pimon is still answering your last question") |
| Answered at once per meeting | 3 (429 `FULL`: "ask again in a moment") |
| The same shared question within 30 s | Returns the earlier one (`duplicate: true`), without a new LLM call |
| Per-person rate limit | `pimonChatLimiter` (shared with Pimon chat) |
| Failure | Only that question shows **Retry**. Stuck PENDING > 5 min → FAILED (maintenance job) |

The limits are counted in Postgres, so they hold across API instances. A PENDING question older
than 2 minutes no longer blocks new ones.

## Realtime

- `meeting:ask` `{meetingId, ask}` is sent when a question is asked and when it's answered, to
  the audience in the table above.
- `meeting:changed` `{id, documents: true}` is sent when a document is added, read or removed.
  The Documents list reloads.

Pages also poll slowly while something is pending, in case the socket is down.

## Where it appears

- **While making or editing a meeting** (the calendar dialog, "New meeting"): **Documents for
  Pimon → Attach**. They upload right after the meeting is saved, through the same route.
- **Meeting page** (`/app/meetings/:id`): an **Ask Pimon** card (thread, "Only you / Everyone"
  switch, Ask), and a **Documents** card (Add a document, status, download, remove).
- **Video room**: the side panel gains **Pimon** (the same thread) and a **Docs** tab, plus a
  ✨ "Ask Pimon" button in the controls. Guests get none of these.

## Config

| Env (ai-service) | Meaning |
|---|---|
| `EMBEDDING_MODEL` | Unset (default) = keyword search only. Set to an embedding model on the same OpenAI-compatible endpoint (e.g. `nvidia/nemotron-3.5-embed-1b` when NVIDIA has it up) to add vector search |
| `EMBEDDING_INPUT_TYPE` | `true` (default) sends NVIDIA's `input_type: passage/query`; set `false` for OpenAI |
| `EMBEDDING_TIMEOUT_SECONDS` | Default 20 |

On 2026-12-23 every NVIDIA embedding model on our key was gone (410), not found (404) or
DEGRADED. That's why keyword search with LLM-made search words is the baseline, not an extra.

## Later

- Guests asking Pimon, with a per-document "guests can see it" setting (the old Team-only /
  All-attendees split).
- Live transcription as a source ("what was said"), and an after-meeting summary.
- OCR for scanned PDFs; auto-delete after N days (resumes).
- A Pimon chat tool to ask about a meeting's documents from the main Pimon page.
