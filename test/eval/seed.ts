/**
 * Deterministic 50-item seed for the eval harness.
 *
 * Inserts 10 bookmarks, 10 history entries, 10 tabs, and 20 snippet-only
 * items into fake-idb. The snippet-only items have generic titles/URLs; their
 * relevance depends entirely on snippet text stored in the snippets store and
 * fed to the lex index via addSnippetText().
 *
 * Returns the populated LexIndex for use with initEngine().
 */

import { items } from '../../src/storage/items.js';
import { vectors } from '../../src/storage/vectors.js';
import { snippets, computeHash } from '../../src/storage/snippets.js';
import { canonicalize } from '../../src/indexer/canonicalize.js';
import { createLex } from '../../src/query/lex.js';
import type { LexIndex } from '../../src/query/lex.js';
import type { Source } from '../../src/shared/item-types.js';
import { pseudoEmbed } from './pseudo-embed.js';

type SeedDef = {
  id: string;
  source: Source;
  title: string;
  url: string;
  folderPath?: string[];
};

type SnippetSeedDef = SeedDef & { snippet: string };

// 10 bookmarks — technical dev topics
const BOOKMARKS: SeedDef[] = [
  {
    id: 'bm-1',
    source: 'bookmark',
    title: 'javascript performance tips',
    url: 'https://v8.dev/blog/js-performance',
    folderPath: ['dev', 'frontend'],
  },
  {
    id: 'bm-2',
    source: 'bookmark',
    title: 'python asyncio guide',
    url: 'https://docs.python.org/3/library/asyncio.html',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-3',
    source: 'bookmark',
    title: 'rust ownership explained',
    url: 'https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html',
    folderPath: ['research'],
  },
  {
    id: 'bm-4',
    source: 'bookmark',
    title: 'postgres index tuning',
    url: 'https://www.postgresql.org/docs/current/performance-tips.html',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-5',
    source: 'bookmark',
    title: 'docker compose networking',
    url: 'https://docs.docker.com/compose/networking/',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-6',
    source: 'bookmark',
    title: 'kubernetes pod affinity',
    url: 'https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-7',
    source: 'bookmark',
    title: 'terraform state management',
    url: 'https://developer.hashicorp.com/terraform/language/state',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-8',
    source: 'bookmark',
    title: 'react hooks patterns',
    url: 'https://react.dev/reference/react',
    folderPath: ['dev', 'frontend'],
  },
  {
    id: 'bm-9',
    source: 'bookmark',
    title: 'git rebase workflow',
    url: 'https://git-scm.com/docs/git-rebase',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-10',
    source: 'bookmark',
    title: 'nginx reverse proxy',
    url: 'https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
    folderPath: ['dev', 'backend'],
  },
];

// 10 history entries — mixed browsing
const HISTORY: SeedDef[] = [
  {
    id: 'hist-1',
    source: 'history',
    title: 'weather san francisco',
    url: 'https://weather.com/weather/today/l/San+Francisco+CA',
  },
  {
    id: 'hist-2',
    source: 'history',
    title: 'stack overflow question about typescript generics',
    url: 'https://stackoverflow.com/questions/tagged/typescript-generics',
  },
  {
    id: 'hist-3',
    source: 'history',
    title: 'mdn array methods reference',
    url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array',
  },
  {
    id: 'hist-4',
    source: 'history',
    title: 'github pull request checklist',
    url: 'https://github.com/features/code-review',
  },
  {
    id: 'hist-5',
    source: 'history',
    title: 'hackernews front page',
    url: 'https://news.ycombinator.com/',
  },
  {
    id: 'hist-6',
    source: 'history',
    title: 'nyt cooking pasta recipes',
    url: 'https://cooking.nytimes.com/topics/pasta',
  },
  {
    id: 'hist-7',
    source: 'history',
    title: 'google flights sfo lax',
    url: 'https://www.google.com/travel/flights',
  },
  {
    id: 'hist-8',
    source: 'history',
    title: 'wikipedia rust language',
    url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
  },
  {
    id: 'hist-9',
    source: 'history',
    title: 'sqlite blog fts5',
    url: 'https://www.sqlite.org/fts5.html',
  },
  {
    id: 'hist-10',
    source: 'history',
    title: 'hn discussion webassembly simd',
    url: 'https://news.ycombinator.com/item?id=38000001',
  },
];

// 10 tabs — active browser tabs
const TABS: SeedDef[] = [
  {
    id: 'tab-1',
    source: 'tab',
    title: 'youtube video about vim keybindings',
    url: 'https://www.youtube.com/watch?v=vim-keybindings',
  },
  {
    id: 'tab-2',
    source: 'tab',
    title: 'slack workspace channel general',
    url: 'https://app.slack.com/client/T0000/C0000',
  },
  {
    id: 'tab-3',
    source: 'tab',
    title: 'notion doc project roadmap 2026',
    url: 'https://www.notion.so/project-roadmap-2026',
  },
  {
    id: 'tab-4',
    source: 'tab',
    title: 'figma design system components',
    url: 'https://www.figma.com/file/design-system-components',
  },
  {
    id: 'tab-5',
    source: 'tab',
    title: 'linear issue backend api',
    url: 'https://linear.app/team/issue/BACK-001',
  },
  {
    id: 'tab-6',
    source: 'tab',
    title: 'google calendar week view',
    url: 'https://calendar.google.com/calendar/r/week',
  },
  {
    id: 'tab-7',
    source: 'tab',
    title: 'chatgpt conversation about databases',
    url: 'https://chatgpt.com/c/databases-conversation',
  },
  {
    id: 'tab-8',
    source: 'tab',
    title: 'aws console ec2 dashboard',
    url: 'https://console.aws.amazon.com/ec2/v2/home',
  },
  {
    id: 'tab-9',
    source: 'tab',
    title: 'datadog metrics dashboard cpu',
    url: 'https://app.datadoghq.com/dashboard/metrics',
  },
  {
    id: 'tab-10',
    source: 'tab',
    title: 'linkedin feed home',
    url: 'https://www.linkedin.com/feed/',
  },
];

const ALL_SEED: SeedDef[] = [...BOOKMARKS, ...HISTORY, ...TABS];

// ─── 20 snippet-only items ──────────────────────────────────────────────────
// Titles and URLs are intentionally generic — query terms appear ONLY in snippet text.

const SNIPPET_ITEMS: SnippetSeedDef[] = [
  {
    id: 'snip-1',
    source: 'bookmark',
    title: 'concurrent programming guide',
    url: 'https://notes.example.com/p/8f2a',
    snippet:
      "Python's asyncio library provides a powerful framework for writing concurrent code using the async/await " +
      'syntax. At its core is the event loop, which schedules and runs coroutines, tasks, and callbacks. A coroutine ' +
      'is defined with the async def keyword and suspended at await expressions, allowing other coroutines to run in ' +
      'the meantime. asyncio.gather() lets you run multiple coroutines concurrently and collect their results. For ' +
      'CPU-bound work, asyncio.run_in_executor() offloads to a thread or process pool without blocking the event loop. ' +
      'Common patterns include using asyncio.Queue for producer-consumer pipelines, asyncio.Lock for mutual exclusion, ' +
      'and asyncio.Semaphore to cap concurrency. Structured cancellation via task.cancel() and asyncio.timeout() ' +
      'prevents resource leaks when coroutines outlive their usefulness.',
  },
  {
    id: 'snip-2',
    source: 'bookmark',
    title: 'modern frontend architecture notes',
    url: 'https://blog.example.com/x/7e1c',
    snippet:
      'React Server Components (RSC) introduce a new model where components render on the server and stream HTML to ' +
      'the client without shipping their JavaScript. RSC differs from SSR in that server components never re-render ' +
      'on the client — only client components hydrate. Streaming allows the browser to progressively paint UI as ' +
      'server components resolve, improving Time-to-First-Byte metrics. The "use client" directive marks a component ' +
      'boundary where the bundle switches from server to client. Data fetching inside server components is direct — ' +
      'no useEffect, no loading states — because the component awaits its data before the first byte is sent. ' +
      'Suspense boundaries wrap slow server subtrees so the rest of the page streams immediately.',
  },
  {
    id: 'snip-3',
    source: 'history',
    title: 'database optimisation techniques',
    url: 'https://wiki.example.com/db/e3b0',
    snippet:
      'PostgreSQL offers several index types beyond the default B-tree. A partial index is created with a WHERE ' +
      "clause so only rows satisfying the predicate are indexed, reducing index size and write overhead. For example, " +
      "CREATE INDEX idx_active ON orders(status) WHERE status = 'active' indexes only active orders. BRIN (Block " +
      'Range INdex) is useful for naturally ordered columns like timestamps: it stores min/max per page range rather ' +
      'than per row, giving tiny index footprints at the cost of less precise lookups. GIN indexes power full-text ' +
      'search and JSONB containment queries. Covering indexes (INCLUDE clause) avoid heap fetches for index-only ' +
      'scans. Expression indexes index the result of a function, enabling fast searches on lower(email). The ' +
      'pg_stat_user_indexes view reveals unused indexes worth dropping.',
  },
  {
    id: 'snip-4',
    source: 'history',
    title: 'network security fundamentals',
    url: 'https://notes.example.com/net/c9f1',
    snippet:
      'TLS 1.3 streamlines the handshake to a single round-trip in the common case, down from two in TLS 1.2. The ' +
      'client sends its key share and supported cipher suites in the ClientHello; the server responds with its key ' +
      'share, certificate, and a Certificate Verify message that proves possession of the private key via a digital ' +
      'signature. Both sides then derive the session keys from the ECDHE shared secret. TLS 1.3 removes weak ' +
      'primitives (RSA key exchange, SHA-1, RC4) and mandates forward secrecy via ephemeral key pairs. The TLS ' +
      'handshake certificate verify step is critical: without it a man-in-the-middle could impersonate the server. ' +
      '0-RTT resumption lets returning clients send application data with the first flight, at the cost of replay ' +
      'susceptibility. Certificate transparency logs allow public audit of issued certificates.',
  },
  {
    id: 'snip-5',
    source: 'tab',
    title: 'container orchestration notes',
    url: 'https://wiki.example.com/ops/5d2e',
    snippet:
      'A Kubernetes Ingress resource exposes HTTP and HTTPS routes from outside the cluster to services within it. ' +
      'The Ingress controller — commonly the nginx ingress controller — watches Ingress objects and configures the ' +
      'underlying load balancer or proxy. Annotations customise behaviour: nginx.ingress.kubernetes.io/rewrite-target ' +
      'rewrites paths, nginx.ingress.kubernetes.io/ssl-redirect enforces HTTPS. TLS termination is configured via ' +
      'the tls section referencing a Secret containing cert and key. Path-based routing sends /api to one service ' +
      'and / to another. Host-based routing serves different virtual hosts from a single IP. IngressClass resources ' +
      'allow multiple controllers to coexist. cert-manager automates TLS certificate provisioning from Let\'s Encrypt.',
  },
  {
    id: 'snip-6',
    source: 'bookmark',
    title: 'machine learning evaluation methods',
    url: 'https://notes.example.com/ml/b4a7',
    snippet:
      'Retrieval-Augmented Generation (RAG) evaluation requires assessing both the retrieval and generation stages ' +
      'independently and end-to-end. Key retrieval metrics include recall at k, which measures the fraction of ' +
      'relevant documents in the top-k results, and MRR (mean reciprocal rank). Generation faithfulness measures ' +
      'whether the answer is grounded in retrieved context using entailment or LLM-as-judge approaches. The RAGAS ' +
      'framework provides automated RAG evaluation metrics computed without ground-truth answers. Context precision ' +
      'captures the fraction of retrieved chunks actually used by the model. Noise robustness tests whether the ' +
      'retrieval augmented pipeline degrades when irrelevant documents are added to the context window.',
  },
  {
    id: 'snip-7',
    source: 'bookmark',
    title: 'API design patterns',
    url: 'https://blog.example.com/api/d5f8',
    snippet:
      'GraphQL federation allows multiple independently-deployed GraphQL services, called subgraphs, to be composed ' +
      'into a single unified supergraph. The router stitches subgraph schemas at query-planning time using the @key ' +
      'directive to identify entity boundaries and @external to reference fields owned by another subgraph. Entity ' +
      'resolution lets the User subgraph define the User type and the Reviews subgraph extend it with review data ' +
      'without coupling the two services. The composed supergraph schema is validated by schema checks in CI to catch ' +
      'breaking changes before deployment. Federation v2 introduces @shareable and @override for more flexible ' +
      'ownership models between subgraph teams.',
  },
  {
    id: 'snip-8',
    source: 'tab',
    title: 'graphics programming notes',
    url: 'https://notes.example.com/gfx/3a9c',
    snippet:
      'WebGPU exposes GPU compute and rendering through a modern JavaScript API. Shaders are written in WGSL ' +
      '(WebGPU Shading Language), a statically-typed language with explicit address spaces. A compute shader is ' +
      'declared with @compute @workgroup_size(64) and dispatched via commandEncoder.beginComputePass(). Bind groups ' +
      'wire GPU buffers and textures to shader bindings using a BindGroupLayout that mirrors the @group/@binding ' +
      'annotations in WGSL. Storage buffers allow shaders to write results back to the CPU. Render pipelines chain ' +
      'vertex and fragment shaders with a GPURenderPipelineDescriptor. WebGPU authoring of WGSL compute shaders ' +
      "avoids the implicit state machine pitfalls of WebGL.",
  },
  {
    id: 'snip-9',
    source: 'history',
    title: 'systems programming concepts',
    url: 'https://wiki.example.com/sys/f7b2',
    snippet:
      "Rust's lifetime system is the borrow checker's mechanism for tracking how long references are valid. Every " +
      "reference has a lifetime, usually inferred, but explicit lifetime annotations like 'a are needed when the " +
      'compiler cannot determine the relationship between input and output lifetimes. A function signature ' +
      "fn longest<'a>(x: &'a str, y: &'a str) -> &'a str tells the borrow checker the returned reference lives " +
      "at least as long as the shorter of x and y. Lifetime elision rules cover the common cases automatically. " +
      "Struct fields holding references require lifetime parameters on the struct definition. The borrow checker " +
      'prevents dangling pointers and use-after-free at compile time without a garbage collector.',
  },
  {
    id: 'snip-10',
    source: 'bookmark',
    title: 'build tool development guide',
    url: 'https://notes.example.com/build/2e6a',
    snippet:
      'A Vite plugin is an object conforming to the Rollup plugin interface with additional Vite-specific hooks. ' +
      'The transform hook intercepts module source code: it receives the code string and module id, and returns ' +
      'transformed code and an optional source map. configureServer provides access to the Vite dev server for ' +
      'adding middleware or WebSocket handlers. resolveId overrides module resolution, useful for virtual modules. ' +
      'The load hook returns module source for virtual ids. Plugins specify enforce: "pre" or "post" to run before ' +
      "or after Vite's built-in transforms. apply: 'build' | 'serve' limits a plugin to specific modes. Hot Module " +
      'Replacement (HMR) is enabled by calling server.ws.send() with a custom event and handling it client-side ' +
      'via import.meta.hot.on(). Rollup rollup plugin hooks are fully compatible with the vite plugin transform.',
  },
  {
    id: 'snip-11',
    source: 'tab',
    title: 'end to end testing notes',
    url: 'https://wiki.example.com/test/9c4d',
    snippet:
      'Cypress commands are asynchronous and chainable, backed by a command queue rather than Promises. A custom ' +
      'command is added via Cypress.Commands.add("login", (email, password) => { ... }) and becomes chainable like ' +
      'any built-in command. Child commands receive the subject from the previous command via the prevSubject option. ' +
      'Custom commands should return cy chains to stay in the Cypress command queue. The cy.wrap() utility promotes ' +
      'any value into the chain. Commands that query the DOM should use cy.get() internally so retry-ability is ' +
      'preserved. The chainable architecture allows expressive test DSLs: cy.login().visit("/dashboard").get() ' +
      'which is a cypress custom chainable command pattern used in real world applications.',
  },
  {
    id: 'snip-12',
    source: 'history',
    title: 'observability and monitoring guide',
    url: 'https://notes.example.com/ops/7f1b',
    snippet:
      'Prometheus recording rules pre-compute expensive or frequently-needed expressions and store the results as ' +
      'new time series. A rule group defines the evaluation interval and a list of rules, each with a record name ' +
      'and expr. Recording rules power alerting rules that would otherwise be too slow to evaluate at alert time. ' +
      'Alerting rules attach labels and annotations and fire when the expression is non-zero for the specified ' +
      'duration (for: 5m). Inhibition rules silence lower-severity alerts when a higher-severity one is already ' +
      'firing. Silences suppress notifications for a defined time window without deleting alert state. Prometheus ' +
      'recording rules and alerting rules together form the backbone of production alerting pipelines.',
  },
  {
    id: 'snip-13',
    source: 'bookmark',
    title: 'authentication security notes',
    url: 'https://blog.example.com/sec/4a8e',
    snippet:
      'JWT rotation strategies address the risk of long-lived tokens being compromised. Short-lived access tokens ' +
      '(15 minutes) paired with longer-lived refresh tokens reduce the attack window. On each access token expiry ' +
      'the client presents the refresh token to obtain a new access token and a new refresh token — rotating the ' +
      'refresh secret invalidates stolen copies. Refresh token families detect reuse: if a consumed refresh token ' +
      'is presented again, all tokens in that family are revoked, flagging a possible theft. The signing secret ' +
      'for JWTs should be rotated periodically; support verifying with both old and new secrets during the cutover ' +
      'window to avoid disrupting active sessions. JWT token rotation is essential for security-hardened APIs.',
  },
  {
    id: 'snip-14',
    source: 'history',
    title: 'authorisation flow documentation',
    url: 'https://notes.example.com/auth/1d5c',
    snippet:
      'OAuth 2.0 PKCE (Proof Key for Code Exchange) protects public clients such as SPAs and native apps against ' +
      'authorisation code interception attacks. Before redirecting to the authorisation server, the client generates ' +
      'a cryptographically random code verifier. It derives a code challenge by base64url-encoding the SHA-256 hash ' +
      'of the verifier. The challenge is sent in the authorisation request; the verifier is sent at the token ' +
      'endpoint. The server hashes the verifier and compares it to the stored challenge — a mismatch rejects the ' +
      'exchange. PKCE replaces client_secret for public clients and is now recommended for all OAuth flows. OAuth ' +
      'PKCE code verifier and challenge form the core of modern secure authorisation.',
  },
  {
    id: 'snip-15',
    source: 'tab',
    title: 'remote procedure call patterns',
    url: 'https://wiki.example.com/rpc/6b3f',
    snippet:
      'gRPC supports four communication patterns defined in .proto service files. Unary RPC is a single request and ' +
      'single response. Server streaming sends one request and receives a stream of responses. Client streaming sends ' +
      'a stream of requests and receives one response. Bidirectional streaming allows both sides to send message ' +
      'streams independently over a single HTTP/2 connection. Protobuf (Protocol Buffers) serialises messages into ' +
      'a compact binary format, making gRPC payloads significantly smaller than JSON. Interceptors add cross-cutting ' +
      'concerns such as auth, logging, and tracing. Deadlines propagate across service calls so a cascading slow ' +
      'dependency does not block the entire chain. gRPC bidirectional streaming with protobuf is the core pattern.',
  },
  {
    id: 'snip-16',
    source: 'bookmark',
    title: 'real time communication guide',
    url: 'https://notes.example.com/rtc/e2a4',
    snippet:
      'WebRTC uses the Interactive Connectivity Establishment (ICE) framework to find the best network path between ' +
      'two peers. Each peer gathers ICE candidates: host candidates from local interfaces, server-reflexive candidates ' +
      'from STUN servers (which reveal the public IP/port), and relay candidates from TURN servers for restrictive ' +
      'NATs. Candidates are exchanged via the signalling channel and tested in priority order by the ICE agent. A ' +
      'STUN server answers binding requests to reveal the mapped address; a TURN server relays all media when direct ' +
      'connectivity fails. The trickle ICE extension sends candidates as they are discovered rather than waiting for ' +
      'gathering to complete. WebRTC ICE candidate STUN TURN negotiation is essential for peer connectivity.',
  },
  {
    id: 'snip-17',
    source: 'history',
    title: 'cloud storage access patterns',
    url: 'https://blog.example.com/cloud/8c5b',
    snippet:
      'AWS S3 presigned URLs grant time-limited access to private objects without sharing credentials. A presigned ' +
      'URL is generated server-side by signing the request parameters (bucket, key, HTTP method, expiry) with IAM ' +
      'credentials and embedding the signature in the URL query string. The expiry can range from 1 second to 7 days ' +
      'for SigV4 signed URLs. Clients use PUT presigned URLs to upload directly to S3 from the browser, bypassing ' +
      'your server. GET presigned URLs serve downloads from private buckets. Presigned POST policies add field-level ' +
      'constraints such as max file size and content-type prefix enforced by S3. Multipart upload presigned URLs ' +
      'allow large file uploads to be parallelised. S3 presigned URL expiry is configured per bucket policy.',
  },
  {
    id: 'snip-18',
    source: 'tab',
    title: 'message queue architecture notes',
    url: 'https://notes.example.com/mq/3f9d',
    snippet:
      'Redis Streams is an append-only log data structure ideal for event sourcing and message queuing. Entries are ' +
      'added with XADD; the auto-generated ID encodes milliseconds and sequence number. XREAD reads new entries from ' +
      'an offset; XRANGE queries a time slice. Consumer groups (XGROUP CREATE) allow multiple consumers to coordinate ' +
      'work: XREADGROUP reads entries and claims them, and XACK acknowledges successful processing. The Pending ' +
      'Entries List tracks delivered-but-unacknowledged messages; XCLAIM reassigns stale messages to a different ' +
      'consumer after a visibility timeout. XLEN returns stream length; XTRIM caps it to a maximum. Redis Streams ' +
      'consumer group with xread and xreadgroup is the standard pattern for reliable message processing.',
  },
  {
    id: 'snip-19',
    source: 'bookmark',
    title: 'infrastructure as code patterns',
    url: 'https://wiki.example.com/iac/c7e2',
    snippet:
      'Terraform state drift occurs when real infrastructure diverges from the state file, typically due to manual ' +
      'console changes or out-of-band automation. terraform plan -refresh-only reads the current state of all ' +
      'managed resources and proposes a state-only update without modifying infrastructure. Importing drifted ' +
      'resources with terraform import brings them under management. State locking via DynamoDB prevents concurrent ' +
      'apply runs from corrupting the state file. Remote backends store state off-machine so teams share a single ' +
      'source of truth. Drift detection pipelines run terraform plan on a schedule and alert on non-empty diffs ' +
      'using exit code 2. Terraform state drift refresh and plan form the core of drift remediation workflows.',
  },
  {
    id: 'snip-20',
    source: 'history',
    title: 'search engine configuration guide',
    url: 'https://notes.example.com/es/5a1f',
    snippet:
      'Elasticsearch analyzers control how text is broken down into tokens at index and query time. An analyzer ' +
      'chains a character filter, a tokenizer, and one or more token filters. The standard tokenizer splits on ' +
      'whitespace and punctuation; the whitespace tokenizer preserves punctuation. Token filters include lowercase, ' +
      'stop (removes stopwords), stemmer (reduces words to their root form), and synonym (expands or contracts ' +
      'terms). A custom analyzer is defined in index settings and referenced by a mapping field. The analyze API ' +
      'lets you test an analyzer output. Edge n-gram tokenizer powers autocomplete by indexing prefixes. For ' +
      'exact-match fields use keyword type with a normalizer instead of an analyzer. Elasticsearch analyzer ' +
      'tokenizer and filter configuration is fundamental to search relevance tuning.',
  },
];

/**
 * Seeds fake-idb with the 50 deterministic items and their pseudo-vectors.
 * Returns a populated LexIndex ready for initEngine().
 *
 * `baseNow` defaults to Date.now(). Items are spread 3 days apart
 * (newest first) across 150 days.
 */
export async function seedProfile(baseNow = Date.now()): Promise<LexIndex> {
  const lex = createLex();

  for (let i = 0; i < ALL_SEED.length; i++) {
    const def = ALL_SEED[i];
    const vec = pseudoEmbed(def.title);
    const vectorHash = `eval-${def.id}`;
    const createdAt = baseNow - i * 3 * 86_400_000;

    await vectors.getOrPut(vectorHash, vec, 1.0, 'pseudo-embed-v1');

    const saved = await items.upsert({
      id: def.id,
      source: def.source,
      url: def.url,
      title: def.title,
      folderPath: def.folderPath,
      createdAt,
      lastVisitAt: def.source === 'history' ? createdAt : undefined,
      visitCount: 1,
      vectorHash,
    });

    lex.add({ id: saved.id, title: saved.title, url: saved.url });
  }

  // ── Snippet-only items ────────────────────────────────────────────────────
  // Item vector is derived from snippet text so semantic scoring works on
  // snippet terms. addSnippetText() populates the lex snippet field.

  for (let i = 0; i < SNIPPET_ITEMS.length; i++) {
    const def = SNIPPET_ITEMS[i];
    const snippetText = def.snippet;
    const chunkText = snippetText.slice(0, 500);

    const chunkVec = pseudoEmbed(chunkText);
    const chunkVectorHash = `eval-snip-chunk0-${def.id}`;
    await vectors.getOrPut(chunkVectorHash, chunkVec, 1.0, 'pseudo-embed-v1');

    // Item vector from full snippet text so semantic scoring finds it
    const itemVec = pseudoEmbed(snippetText);
    const itemVectorHash = `eval-snip-${def.id}`;
    await vectors.getOrPut(itemVectorHash, itemVec, 1.0, 'pseudo-embed-v1');

    const createdAt = baseNow - (ALL_SEED.length + i) * 3 * 86_400_000;

    const saved = await items.upsert({
      id: def.id,
      source: def.source,
      url: def.url,
      title: def.title,
      folderPath: def.folderPath,
      createdAt,
      lastVisitAt: def.source === 'history' ? createdAt : undefined,
      visitCount: 1,
      vectorHash: itemVectorHash,
    });

    const { canonicalUrl } = canonicalize(def.url);
    const snippetHash = await computeHash(canonicalUrl, snippetText);
    await snippets.upsert({
      hash: snippetHash,
      itemId: saved.id,
      canonicalUrl,
      text: snippetText,
      chunks: [{ index: 0, text: chunkText, vectorHash: chunkVectorHash }],
      status: 'ok',
      modelId: 'pseudo-embed-v1',
      createdAt,
      updatedAt: createdAt,
      bytes: new TextEncoder().encode(snippetText).length,
    });

    lex.add({ id: saved.id, title: saved.title, url: saved.url });
    lex.addSnippetText(saved.id, chunkText);
  }

  return lex;
}
