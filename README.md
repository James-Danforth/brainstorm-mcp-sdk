# Brainstorm MCP SDK and Web Reader

This repository contains the standalone SDK, scaffolding scripts and the Windows web reader. For the compiler-integrated `@tool` workflow and `brainstorm init --mcp`, see [Brainstorm's native MCP guide](https://github.com/James-Danforth/brainstorm/blob/master/docs/mcp.md).

Windows x64 · Brainstorm 0.1.10 · WinHTTP and Winsock · no external runtime packages

## Build and run

From this directory in PowerShell, run

```powershell
brainstorm test --strict
brainstorm build --release
.\dist\web-mcp.exe fetch https://www.iana.org/help/example-domains
.\dist\web-mcp.exe search "python asyncio"
.\dist\web-mcp.exe serve
```

No arguments also starts the stdio server. Each input line is one JSON-RPC request. Stdout carries responses only in server mode. The CLI prints a JSON result or writes a diagnostic to stderr and exits nonzero.

T3 uses the absolute path to the executable with no arguments. The server advertises exactly three read-only tools. Search works without a key or search provider. The CLI accepts a quoted query as one argument.

## Public GitHub repositories

Use `github: brainstorm user:James-Danforth` or `github: topic:compiler language:Rust` in the search tool. The CLI equivalent is `.\dist\web-mcp.exe search "github: brainstorm user:James-Danforth"`. Only queries with this prefix opt into the GitHub repository API, even if SearXNG is configured. The text after the prefix goes to GitHub without authentication. Avoid including secrets. GitHub rate limits apply. Results link to public repository homepages and are cached locally for one hour. This searches repository metadata and supports GitHub qualifiers such as `in:readme`. It does not search individual source files.

## Built-in documentation directory

After checking the local index, search looks for matching Python modules, Rust book chapters and React hooks in a compact directory embedded in the binary. A directory result contains a reference title, URL and short description. It does not download a page or imply that the URL has just been checked. Use fetch to read the live page. Unmatched queries still use normal discovery.

The first permitted page after a fresh robots check waits only for the site's declared crawl delay. Subsequent requests to that host, including redirects and retries, wait at least 1.5 seconds or the declared delay, whichever is longer. Cached rules also prevent requests to disallowed paths. WinHTTP negotiates gzip and deflate and the reader limits decompressed bodies to 2 MiB.

Run `node benchmark-fetch.mjs` to measure four live URLs in a temporary empty profile. Timings include CLI startup. The script estimates the time spent checking rules, downloading (including any redirect delays), and processing using cache file timestamps.

Run `node benchmark-search.mjs` to measure empty-cache CLI searches including process startup. Run `node catalog.mjs` to refresh the compiled directory source from the three official indexes through the installed reader, then rebuild the executable. Use `--offline` to regenerate from existing cached indexes. The generated directory is included in the source tree.

## Local search and on-demand discovery

Every successful page read can populate the shared index. The first search imports up to 256 fresh cached pages. A per-page file stores term frequencies for up to 32,768 distinct terms under the cache's index directory. Queries scan up to 256 such files and rank matches by term coverage, title, URL and frequency. The oldest indexed page is evicted when the index is full. This limit applies to the index only. Cached documents remain on disk. Search ignores entries older than 24 hours.

Use a technology name and a topic, such as `rust ownership`, `python pathlib` or `react useState`. For a strong local match, the reader returns up to the requested limit without a network request. If the query matches a known source and local coverage is weak, it reads one documentation landing page, ranks same-host links, and tries an XML sitemap if there are no matching links. It follows at most two candidate documents and stops starting new candidate requests after 12 seconds. In-flight requests, rate limits and redirects can extend total time. Repeat searches reuse the cache.

The registry in web_mcp/core/discovery.bs maps topic keywords to HTTPS landing pages. Add a space-separated keyword list, a pipe and a URL to the sources array, then rebuild. Prefer a reference index or table of contents with direct links. Discovery does not traverse other hosts, compressed sitemaps or nested sitemap indexes. Website operators can see requested URLs. The default engine keeps the search string local.

Coverage is limited to cached pages and the registry. Unknown topics can return an empty list, as can blocked or unavailable sources. Fetching a known URL adds it to the searchable collection. For optional external search, setting SEARXNG_URL explicitly switches search to that HTTPS provider and sends it the query.

## Reuse the SDK

From this directory, create a new standalone project, compile it, and exercise both protocol versions over stdio with one command. The destination must be new and its parent must exist.

```powershell
node sdk.mjs init ..\my-mcp
node sdk.mjs test ..\my-mcp\dist\server.exe
node benchmark-mcp.mjs dist/web-mcp.exe
```

The first command also calls the sample ping tool and checks argument rejection. The second checks discovery, initialization, listing, and protocol ping without invoking application tools. Both emit a single JSON summary on success. Edit the generated boundaries/main.bs and rebuild with Brainstorm. Register the resulting executable directly. The executable does not require Node. The scripts use Node built-ins. To measure serialized tool and result tokens, append --tokens to the benchmark command with Python and tiktoken available. These counts exclude gateway wrappers, hidden instructions and client-side tool filtering.

For a new tool, define its schema once and loop over next_call(server, tools). This handles discovery, notifications, listing and protocol errors. An empty name means EOF. Validate arguments in the handler, run the operation, then emit complete or failure. The tool helper marks tools read-only, so use it only for operations that fit that annotation.

The four Brainstorm files in mcp_sdk form an independent source module set. Copy that directory into a project, enable Cli and Ffi, and use examples/ping.bs.in as the entry source. The test harness builds this standalone project under .brainstorm/standalone/ping. The SDK needs no HTTP, DNS or filesystem access.

- schema.tool builds a read-only descriptor. with_output optionally attaches an object output schema. Both use JSON Schema 2020-12.
- stdio.read_frame reads a line up to 1 MiB. Pass it to router.route with the server name and descriptors. An empty route name means emit the immediate response, which is empty for notifications.
- Validate the tool arguments and dispatch at the boundary. Return router.complete for a text result or jsonrpc.failure for a protocol error. The reader serializes each bounded result once as JSON text.
- Discovery reports both supported revisions. Per-request metadata selects 2026-07-28. Requests without that marker use the 2025-11-25 response shape.

## Reader behavior

The reader requests Markdown first. Its HTML converter uses a lightweight tag scanner, a main/article preference and a text-density heuristic. It does not execute JavaScript or apply external CSS. Treat all returned content as untrusted. Markdown and plain text bypass HTML conversion.

The opening slice uses s0. Headings at levels 1–4 receive sequential IDs, excluding fenced code. Each section ends at the next indexed heading. The outline shows up to 40 headings. The default 500-token content budget excludes metadata, the outline and JSON-RPC encoding. Estimates use one token per four Unicode code points. Ranking uses case-insensitive term frequency with length normalization and bounded neighboring paragraphs.

WinHTTP uses direct HTTPS on port 443. Use ASCII hostnames and percent-encoded URLs. The server validates DNS results and pins a public IPv4 answer while retaining the hostname for TLS. IPv6-only sites, custom ports and redirected robots files fail closed. A short-lived hidden worker from the same executable enforces the five-second limit per network operation. Robots checks, host delays, retry waits and up to three redirects can extend total tool time. A named mutex serializes requests per host. Delays over 30 seconds defer the request instead of sleeping inline.

The per-user cache is under %USERPROFILE%\.cache\web-mcp. URL hashes name the entries. Compression provides no confidentiality. Page and robots freshness lasts 24 hours. Expired files remain on disk until replaced. The process keeps up to 50 recently used pages. A separate in-process cache reuses up to 32 successful nonempty searches for up to 15 seconds. Fetch and find calls clear it. Changes from other processes may take that long to appear.

## Updating shared modules

From this directory run `node sdk.mjs check-sync ../brainstorm` to compare the
standalone sources against a sibling Brainstorm checkout. Run
`node sdk.mjs sync ../brainstorm` to refresh them, then run the strict tests,
release build and offline test suite. Normal builds need no sibling checkout.
Edit the standard library for shared protocol and codec changes. The standalone
tool check and response format live in `examples/router.bs.in`. The Brainstorm
packaging tool in `examples/sync.bs.in` selects the required functions, adapts
module names and caps cache varints at four bytes.

## BSC storage

The reader publishes JSON before starting a hidden compression worker from the same binary. For records from 1 KiB through 4 MiB it keeps BSC only if smaller, verifies the written archive against the entire input, then checks for a newer write under a per-page mutex. Interrupted jobs leave readable JSON. Run `dist\web-mcp.exe compact` to process existing records. The output is the number converted. Invalid archives are treated as cache misses.

The reader uses a single-token BSC5 JSON profile plus a trailing 32-byte checksum. The upstream decoder can restore the page JSON. The cache decoder expects this specific profile. The reader's copy of the Brainstorm codec uses a 64 KiB match history, bounded chain probes, one-byte lazy matching and a 10-bit Huffman lookup table. See BSC-LICENSE. Token frequency indexes stay separate and uncompressed. A query ranks documents before decoding selected pages for excerpts.

Run `node benchmark-cache.mjs` with Node 22.22 or newer and Brainstorm installed. It uses a temporary copy of the current page cache and expects a hit for the query `http`. Set BASELINE_BINARY to a previous executable for a reader comparison. The codec benchmark reports median in-memory encode and decode times for three timed passes after warmup, including BSC checksum work, excluding file I/O. The reader benchmark measures five fresh stdio processes with one initial search and eleven repeats each. It reports medians and excludes network access. Results depend on the local corpus.

## Tests and benchmark

Node.js is needed only for the integration harness. After building, run

```powershell
node test.mjs
node test.mjs --live
```

The first command builds isolated SDK and conversion examples, exercises both protocol revisions, checks five synthetic HTML fixtures and tests search ranking, persistence, expiry and sitemap discovery in isolated caches. Columns are filename, raw HTML estimate, opening content estimate and serialized fetch payload estimate. The live option also checks loopback denial, reads an IANA document and discovers Python modules from a fresh cache. Neither command launches a T3 client or requires a search provider.
