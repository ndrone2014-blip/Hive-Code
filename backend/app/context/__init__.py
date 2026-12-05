"""Project understanding: symbol index, import graph, entry points and relevance ranking.

The index is rebuilt only when the project's files change (fingerprint of paths +
content hashes), so it stays fresh without re-reading projects on every request.
Retrieval is lexical + structural today; `rank_files` is the single place a future
embedding retriever would plug in.
"""
