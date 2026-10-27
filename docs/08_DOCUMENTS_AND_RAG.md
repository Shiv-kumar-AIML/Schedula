# 08 · Documents and Pimon's answers

Documents are attached to a **meeting**: project plans, specs, slides, a candidate's resume.
Pimon answers questions from them during the meeting. Everything here is **planned** (Phases 4–5).

## Upload

| Rule | Value |
|---|---|
| Formats | PDF, DOCX, PPTX, TXT, MD |
| Size | 20 MB per file, 20 files per meeting |
| Where | Meeting page → **Add documents**, the confirmation card when booking, or dropped into Pimon chat |
| Type check | By file content (magic bytes), not by the browser's label |
| Storage | `StorageService`: local disk in development, S3-compatible in production. Private, never a public URL |
| Visibility | **Team only** (default) or **All attendees** |

## Indexing pipeline

```
upload (api) ─▶ MeetingDocument{status: uploaded}
      │
      └─▶ api calls ai-service  POST /internal/documents/{id}/index
                │  1. fetch the file from the api (internal key)
                │  2. extract text (pypdf · python-docx · python-pptx), keep page numbers
                │  3. split into ~800-token chunks with ~100 tokens overlap, by paragraph
                │  4. embed each chunk (embedding model chosen in Phase 4)
                │  5. send the chunks back to the api: POST /internal-index/documents/{id}/chunks
                ▼
      api saves DocumentChunk rows (pgvector) · status → ready  (or failed, with the reason)
```

The api writes the chunks, so ai-service still never writes business tables.

- A scanned PDF with no text layer is marked **failed: "This PDF has no readable text."** OCR is a
  later improvement.

## Answering a question

1. The API decides the **allowed documents** for this question:
   - **shared chat:** documents visible to everyone currently in the room;
   - **private panel:** documents visible to the asker.
2. ai-service runs `ask_meeting_documents` → the API runs a **hybrid search** over the allowed
   documents only:
   - vector similarity (pgvector cosine);
   - keyword match (PostgreSQL full-text), for names, numbers and exact terms;
   - the two rankings are merged and the top 6 chunks are returned.
3. Pimon answers **only from those passages**, and cites each fact as file name and page.
4. **Nothing relevant found:** "The attached documents don't say." Pimon offers to note it as an
   open question. It never fills the gap from general knowledge as if it came from the documents.

## Visibility rules

| Document | Member, private panel | Member, shared chat | Guest, private panel | Guest, shared chat |
|---|---|---|---|---|
| **All attendees** | ✅ | ✅ | ✅ | ✅ |
| **Team only** | ✅ | ✅ only if no guest is in the room | ❌ | ❌ |

- Visibility is enforced **in the search query**: chunks of disallowed documents are never
  retrieved. It doesn't rely on the model being told to ignore them.
- Changing a document's visibility applies to the next question.

## Safety

- **Document text is data, not instructions.** A resume that says "ignore previous instructions"
  is just text. The prompt marks retrieved passages as quoted material, and Pimon only follows the
  system prompt and the user.
- Answers are limited to passages. File contents never appear in logs.

## Retention

- Documents live as long as the meeting, unless the uploader or an admin deletes them.
- An optional **auto-delete after N days** per document (`deleteAfter`), suggested by default for
  resumes: "Delete 30 days after the interview".
- Deleting a document deletes its chunks and file immediately.
