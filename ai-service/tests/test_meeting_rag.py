"""Pimon in meetings (D44): reading documents, search words, and answers that must cite."""

import io

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import document_reader, embeddings, meeting_answer
from app.services.document_reader import UnreadableDocument, chunk, read_document
from app.services.llm_client import LLMResult
from app.services.meeting_answer import NOT_FOUND_REPLY, Source, check_citations, clean_terms

client = TestClient(app)


class ScriptedLLM:
    """Replies with the given texts in order and records what it was sent."""

    def __init__(self, *replies: str) -> None:
        self.replies = list(replies)
        self.calls: list[list[dict]] = []

    async def stream(self, messages, tools, *, require_tool=False):
        self.calls.append([dict(m) for m in messages])
        yield LLMResult(content=self.replies.pop(0), model="test-model")


# ── Reading files ────────────────────────────────────────────────────────────


def test_text_files_become_passages_with_no_page():
    result = read_document(b"Budget\n\nThe budget is 50,000 for Q3.\n\nOwner: <person>.", "text")
    assert result.pages is None
    assert [p.ordinal for p in result.passages] == [0]
    assert "50,000" in result.passages[0].text and result.passages[0].page is None


def test_long_text_is_split_into_ordered_passages_under_the_limit():
    paragraphs = "\n\n".join(f"Paragraph {i}. " + "word " * 120 for i in range(30))
    passages = chunk([(None, paragraphs)])
    assert len(passages) > 5
    assert [p.ordinal for p in passages] == list(range(len(passages)))
    assert all(len(p.text) <= document_reader.CHUNK_MAX for p in passages)


def test_a_passage_never_crosses_a_page():
    passages = chunk([(1, "First page text."), (2, "Second page text.")])
    assert [(p.page, p.text) for p in passages] == [(1, "First page text."), (2, "Second page text.")]


def test_one_huge_paragraph_is_hard_split():
    passages = chunk([(None, "x" * 5000)])
    assert len(passages) >= 3 and all(len(p.text) <= document_reader.CHUNK_MAX for p in passages)


def test_docx_paragraphs_and_tables_are_read():
    import docx

    document = docx.Document()
    document.add_paragraph("Launch date is 14 March.")
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "Owner"
    table.rows[0].cells[1].text = "Design team"
    buf = io.BytesIO()
    document.save(buf)
    text = " ".join(p.text for p in read_document(buf.getvalue(), "docx").passages)
    assert "14 March" in text and "Owner | Design team" in text


def test_pptx_slides_are_pages():
    from pptx import Presentation

    deck = Presentation()
    for title in ("Roadmap", "Risks: hiring is slow"):
        slide = deck.slides.add_slide(deck.slide_layouts[1])
        slide.shapes.title.text = title
    buf = io.BytesIO()
    deck.save(buf)
    result = read_document(buf.getvalue(), "pptx")
    assert result.pages == 2
    assert [(p.page, p.text) for p in result.passages] == [(1, "Roadmap"), (2, "Risks: hiring is slow")]


def test_pdf_pages_are_kept():
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    # A blank page has no text layer: the same answer as a scan.
    with pytest.raises(UnreadableDocument) as info:
        read_document(buf.getvalue(), "pdf")
    assert info.value.code == "NO_TEXT"


def test_broken_and_empty_files_are_refused_with_a_reason():
    with pytest.raises(UnreadableDocument) as broken:
        read_document(b"%PDF-1.7 not really", "pdf")
    assert broken.value.code == "BROKEN"
    with pytest.raises(UnreadableDocument) as not_zip:
        read_document(b"plain bytes", "docx")
    assert not_zip.value.code == "BROKEN"
    with pytest.raises(UnreadableDocument) as empty:
        read_document(b"", "text")
    assert empty.value.code == "EMPTY"


def test_a_zip_bomb_is_refused_before_parsing(monkeypatch):
    import docx

    document = docx.Document()
    document.add_paragraph("hello")
    buf = io.BytesIO()
    document.save(buf)
    monkeypatch.setattr(document_reader, "MAX_UNZIPPED", 10)
    with pytest.raises(UnreadableDocument) as info:
        read_document(buf.getvalue(), "docx")
    assert info.value.code == "TOO_BIG"


# ── Search words ─────────────────────────────────────────────────────────────


def test_search_terms_are_word_like_only():
    terms = clean_terms("budget, Q3; DROP TABLE x | & !! ':*", "kitna budget hai?")
    assert "budget" in terms and "q3" in terms
    assert all(t.replace("-", "").replace(".", "").replace("/", "").isalnum() for t in terms)
    assert len(terms) == len(set(terms))


async def test_search_terms_use_the_model_line():
    llm = ScriptedLLM("budget, cost, Q3")
    terms = await meeting_answer.search_terms("Q3 ka budget kitna hai?", llm=llm)  # type: ignore[arg-type]
    assert terms[:3] == ["budget", "cost", "q3"]


async def test_search_terms_fall_back_to_the_questions_words_when_the_model_fails():
    class Broken:
        async def stream(self, *_a, **_k):
            raise RuntimeError("down")
            yield  # pragma: no cover

    terms = await meeting_answer.search_terms("Who owns the launch?", llm=Broken())  # type: ignore[arg-type]
    assert "launch" in terms and "owns" in terms


# ── Answers must cite ────────────────────────────────────────────────────────

SOURCES = [
    Source(1, "Meeting details", "Design review, 10:00"),
    Source(2, "plan.pdf, page 3", "Budget is 50,000."),
]


def test_citations_of_sources_that_were_not_sent_are_removed():
    text, cited = check_citations("The budget is 50,000 [2][7]. Also [1, 9] .", {1, 2})
    assert cited == [2, 1]
    assert "[7]" not in text and "[9]" not in text and "[2]" in text


async def test_a_cited_answer_goes_out():
    llm = ScriptedLLM("The budget is 50,000 [2].")
    result = await meeting_answer.answer("budget?", "<company>", SOURCES, llm=llm)  # type: ignore[arg-type]
    assert result.found and result.cited == [2] and result.text == "The budget is 50,000 [2]."
    sent = llm.calls[0][1]["content"]
    assert "[2] plan.pdf, page 3\n<<<\nBudget is 50,000.\n>>>" in sent


async def test_an_uncited_answer_gets_one_more_round_then_is_replaced():
    llm = ScriptedLLM("It's probably 60,000.", "Still a guess.")
    result = await meeting_answer.answer("budget?", "", SOURCES, llm=llm)  # type: ignore[arg-type]
    assert not result.found and result.text == NOT_FOUND_REPLY
    assert len(llm.calls) == 2 and "no valid citation" in llm.calls[1][-1]["content"]


async def test_the_second_round_can_fix_it():
    llm = ScriptedLLM("50,000.", "It is 50,000 [2].")
    result = await meeting_answer.answer("budget?", "", SOURCES, llm=llm)  # type: ignore[arg-type]
    assert result.found and result.cited == [2]


async def test_not_found_and_no_sources_never_guess():
    llm = ScriptedLLM("NOT_FOUND")
    assert (await meeting_answer.answer("x?", "", SOURCES, llm=llm)).text == NOT_FOUND_REPLY  # type: ignore[arg-type]
    nothing = ScriptedLLM()
    result = await meeting_answer.answer("x?", "", [], llm=nothing)  # type: ignore[arg-type]
    assert not result.found and nothing.calls == []


async def test_reasoning_tags_are_dropped():
    llm = ScriptedLLM("<think>hmm [9]</think>It is 50,000 [2].")
    result = await meeting_answer.answer("budget?", "", SOURCES, llm=llm)  # type: ignore[arg-type]
    assert result.text == "It is 50,000 [2]."


# ── Embeddings are optional ──────────────────────────────────────────────────


async def test_no_embedding_model_means_keyword_only():
    assert await embeddings.embed(["a"], "query") == (None, None)


# ── Routes ───────────────────────────────────────────────────────────────────


def test_routes_need_the_key_and_an_identity(gateway_headers):
    assert client.post("/internal/meetings/query", json={"question": "x"}).status_code == 401
    only_key = {"X-Internal-Service-Key": gateway_headers["X-Internal-Service-Key"]}
    assert (
        client.post("/internal/meetings/query", json={"question": "x"}, headers=only_key).status_code == 403
    )
    assert (
        client.post("/internal/documents/read?kind=text", content=b"hi", headers=only_key).status_code == 403
    )


def test_bodies_reject_unknown_fields_like_an_org_id(gateway_headers):
    res = client.post(
        "/internal/meetings/answer",
        json={"question": "x", "sources": [], "organizationId": "other"},
        headers=gateway_headers,
    )
    assert res.status_code == 422


def test_read_route_returns_passages_or_a_reason(gateway_headers):
    ok = client.post(
        "/internal/documents/read?kind=text", content=b"Hello team.\n\nBudget: 5.", headers=gateway_headers
    )
    assert ok.status_code == 200
    assert ok.json() == {
        "pages": None,
        "passages": [{"ordinal": 0, "page": None, "text": "Hello team.\n\nBudget: 5.", "embedding": None}],
        "embeddingModel": None,
    }
    bad = client.post("/internal/documents/read?kind=pdf", content=b"nope", headers=gateway_headers)
    assert bad.status_code == 422 and bad.json()["message"]["code"] == "BROKEN"
    unknown = client.post("/internal/documents/read?kind=exe", content=b"x", headers=gateway_headers)
    assert unknown.status_code == 422


def test_answer_route_with_no_sources_says_so_without_the_model(gateway_headers):
    res = client.post(
        "/internal/meetings/answer", json={"question": "x", "sources": []}, headers=gateway_headers
    )
    assert res.status_code == 200
    assert res.json() == {"answer": NOT_FOUND_REPLY, "cited": [], "found": False, "model": None}
