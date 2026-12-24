# Ollama Deployment & Retrieval Guide

## Default Local Models
For CPU-only development machines with 12 GB Docker RAM, Quillion recommends `nomic-embed-text` (768 dimensions, 274 MB) for embeddings and `qwen2.5:3b` (Q4_K_M, 1.9 GB) for chat generation.

## Context Window Configuration
Quillion calls Ollama's native `/api/chat` endpoint and passes `options.num_ctx` explicitly (default `8192`) so retrieved passages are never silently truncated by Ollama's smaller default window.

## Hybrid Retrieval Settings
Inside one PostgreSQL transaction, Quillion sets `hnsw.iterative_scan = relaxed_order`, `hnsw.ef_search = 40`, and `hnsw.max_scan_tuples = 20000`, then merges pgvector cosine results with GIN full-text search via Reciprocal Rank Fusion (`k = 60`).

## Keep-Alive Policy
Setting `OLLAMA_KEEP_ALIVE=30m` keeps the local chat model warm in memory for thirty minutes between questions.
