# Quillion — Retrieval Evaluation Suite (`eval/`)

Benchmarks **Hit Rate@5**, **MRR**, **Citation Accuracy**, **Negative False-Positive Rate**, and real **p50/p95 retrieval & TTFT latencies** against your live Quillion stack.

## Corpus (`eval/corpus/`)
- `quillion_architecture.md` (Markdown with section headings)
- `ollama_runbook.md` (Markdown with section headings)
- `storage_policy.txt` (Plain text)
- `security_operations.pdf` (2-page text-layer PDF generated via `node eval/build-pdf.mjs`)

## Running the Evaluation
1. Ensure Quillion is running (`https://localhost:8443`) with `nomic-embed-text` and `qwen2.5:3b` pulled.
2. Run:
   ```powershell
   $env:EVAL_EMAIL="admin@quillion.lan"
   $env:EVAL_PASSWORD="YourPasswordHere"
   npm run eval:retrieval
   ```
   *(All corpus docs are placed inside an isolated `"Quillion Eval"` category, and temporary chat threads are deleted automatically after each question.)*

Results are printed to the console and written to `eval/last-report.json` (gitignored).
