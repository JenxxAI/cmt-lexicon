# Community setup

Glossary pages render per request to issue fresh script nonces. Community uses same-origin Next.js server endpoints on Vercel; a static-only host cannot run authenticated Community. The curated component and website JSON files are independent. No project has been provisioned automatically and no OAuth secret belongs in this repository.

## Create the backend

1. Create a Supabase project in your own account and choose an appropriate region and spending limits.
2. Run all SQL files in `supabase/migrations/` in filename order once in the project's SQL editor, or apply it using the Supabase CLI migration workflow. This creates tables, read policies, and submission/moderation functions. Do not expose the `community_private` schema through the Data API.
3. In Supabase Authentication, configure GitHub as the sign-in provider. Create a GitHub OAuth App with the callback URL shown by Supabase (`https://YOUR_PROJECT.supabase.co/auth/v1/callback`). Put the OAuth client ID and secret in Supabase's GitHub provider settings, never in a `NEXT_PUBLIC_` variable. No repository-write permission is needed for community authors.
4. Set the Supabase Site URL to your production origin. Allow `https://YOUR_SITE/api/community/callback/?state=*` in the redirect allowlist (include any configured base path). The wildcard is limited to the random state query on this exact host and callback path. Add the equivalent localhost callback only for local development. Never allow arbitrary hosts or paths. Disable sign-in providers you do not intend to support, including email signup if GitHub-only access is desired. Submissions also require a GitHub identity in the database.
5. Set these **server-only** environment variables locally and in Vercel:
   ```text
   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
   COMMUNITY_ORIGIN=https://YOUR_SITE
   COMMUNITY_COOKIE_KEY=BASE64_ENCODED_RANDOM_32_BYTE_KEY
   ```
   Generate `COMMUNITY_COOKIE_KEY` securely (32 random bytes, base64); never commit or paste it into chat. Keep it stable across instances. Rotating it signs everyone out. Do not prefix these variables with `NEXT_PUBLIC_`. Use the publishable/anon key, **not** service-role or secret keys: API calls run with the user's JWT and retain RLS. `COMMUNITY_ORIGIN` must be the exact origin with no trailing slash. Only development permits HTTP on localhost/127.0.0.1. Configure a separate origin and cookie key for each preview environment.

   Sessions use AES-256-GCM encrypted `__Host-community-session` cookies with HttpOnly, Secure, SameSite=Lax, Path=/, no Domain, and a seven-day absolute lifetime. Credentials are never returned in JSON; only ID, GitHub handle and permitted avatar URL reach the browser. PKCE verification stays server-side in a separate ten-minute cookie. POST endpoints require the configured Origin and JSON content type, and session responses are not cached. The server refreshes credentials near expiry and verifies the user with Supabase. Community checks the signed session ID and user ID against an active Auth session for private reads and writes. Apply the active-session migration before deploying the API code. After Supabase commits session removal, subsequent requests lose authenticated access even while the JWT is unexpired.

   On rollout, existing browser SDK sessions are discarded; users must sign in again. Keep the existing public Supabase URL/key variables only if needed by the separate feedback form. Deploy using Vercel's Next.js preset with its default output directory (remove any `out` override). Use `npm run start` after building locally. GitHub Pages cannot host this version's API routes.
6. Sign in with your own GitHub account. In Supabase Auth → Users, copy your user UUID and appoint yourself via the SQL editor:
   ```sql
   insert into community_private.moderators (user_id)
   values ('REPLACE_WITH_YOUR_AUTH_USER_UUID');
   ```
   Users cannot appoint themselves, approve through metadata, or write tables directly. Grant moderator access only to trusted maintainers. Reload the page to see Review queue.

Provider reference: https://supabase.com/docs/guides/auth/social-sign-in/auth-github
RLS reference: https://supabase.com/docs/guides/database/postgres/row-level-security

## Publication and limits

- Visitors can browse approved projects and use the editor without an account. Local drafts are saved manually in the current browser; save before leaving to sign in.
- Submit requires GitHub sign-in and an MIT-license confirmation. All new submissions start `pending`. Only the author and moderators can read them. Public metadata and code are readable only after approval.
- Projects are immutable to authors after submission. Remix/resubmit to propose a revision; the new submission goes through approval again. Withdraw removes the original from public browsing. Moderators can reject pending items or unpublish approved ones.
- GitHub author handles come from the provider identity record, not user-editable profile metadata. Remixes retain the original project ID.
- PostgreSQL enforces 100,000 UTF-8 bytes per file, 300,000 bytes total, 5 submissions per rolling hour and 20 per rolling 24 hours per account. A per-user transaction lock prevents concurrent requests from evading the quota. Invalid transactions do not consume a submission. Withdrawing does not reset quotas.
- Exports have the same source-size limit and a small HTML wrapper. They happen locally. Once code is public, users can copy it; client-side download counts are not a meaningful security boundary. There is no claim to limit offline exports.
- Limits are per account, not per IP. Before broad promotion, configure Supabase Auth abuse controls/CAPTCHA as appropriate and monitor database/API usage and costs. Approval is still a human responsibility.
- Private submission events older than 48 hours may be removed with a scheduled database job to limit log growth; never delete recent events to reset a user's quota.

## Preview safety and supported source

HTML/CSS/JavaScript only. No package installation, React compilation, external scripts, or remote assets in this first version. Importing a file only loads its text into the editor in your browser; nothing is uploaded until you submit. Gallery cards do not run user code. Visitors explicitly choose Run preview. The iframe uses `sandbox="allow-scripts"` without same-origin, forms, popups, or top-navigation privileges. A CSP inside the document blocks network connections, child frames, workers, and external resources. All author text outside the iframe uses normal React escaping. Previews are isolated but cannot guarantee protection from CPU-heavy loops or every browser bug: review source before running it and reload if needed.

Never enter secrets into a community project. Exported HTML contains executable JavaScript and should be treated as untrusted code. Human approval is not a guarantee of security.

## Import and preview images

The editor can import `.html` (split into the HTML, CSS and JS tabs), `.css` and `.js` files, and attach up to four screenshots per project. The first is the cover; two or more become a sideways carousel on the project card and the project page.

One-time setup, in the Supabase SQL editor, after the base migration: run `supabase/migrations/20261111000001_community_previews.sql`. It adds `community_projects.previews`, a **private** `community-previews` bucket (600 KB per file, WebP/PNG/JPEG only) with storage policies, and replaces `submit_community_project` with a version that accepts the image paths. Do not rerun it.

- **Moderation covers images.** Files are readable by the public only while an *approved* project references them. Pending, rejected, withdrawn and unreferenced files are visible only to their owner and moderators. The gallery reads images through a same-origin endpoint with a fresh RLS check on each request.
- **Limits.** Four images per project, 500 KB each after the browser resizes to 1280 px and re-encodes (this also removes EXIF/GPS data), and 40 stored files per account including unsubmitted uploads. SVG and GIF are rejected because SVG can carry script.
- **The database re-checks everything.** Paths must sit in the submitter's own folder, be unique and exist in the bucket. Anonymous users cannot upload or submit.
- **Orphans.** If a submit fails, the browser deletes what it just uploaded. Uploads from abandoned tabs and images of withdrawn projects stay until cleaned up; delete bucket objects that no `previews` array references, for example monthly.
- **Content Security Policy.** The page CSP in `src/proxy.ts` allows local blob thumbnails and same-origin preview images.
- Screenshots are not stored with local drafts. Add them after signing in, right before you submit.

## Verify before launch

Run `npm run validate`, `npm run typecheck`, `npm test`, and `npm run build`. The database test uses an isolated in-memory PostgreSQL engine with simulated Supabase auth claims; it does not replace a hosted smoke test.

With two real GitHub accounts and one moderator, verify: OAuth callback, a saved local draft surviving sign-in, a pending submission invisible to the other account/anonymous browser, forbidden direct updates, approval making it public, rejection notes visible to its author, withdrawal removing it from the gallery, quota errors, and mobile editor/export behavior. No real Supabase credentials were available during implementation, so production OAuth and hosted database activation require this setup and smoke test.

## UI Lexicon hosted project

Created in CMT on the quoted $0/month option, Singapore region: [ui-lexicon dashboard](https://supabase.com/dashboard/project/ztalqkwgaahxexkjquzl). Database migrations are already applied; do not rerun the initial migration on this project.

- Project URL: `https://ztalqkwgaahxexkjquzl.supabase.co`
- GitHub OAuth App callback: `https://ztalqkwgaahxexkjquzl.supabase.co/auth/v1/callback`
- Production Site URL: `https://cmt-lexicon.vercel.app`
- Allowed production redirect: `https://cmt-lexicon.vercel.app/api/community/callback/?state=*`

The owner handles GitHub OAuth credentials and the server-only Vercel variables above. No keys were retrieved or added during setup. After enabling GitHub sign-in, sign in once and appoint the owner's actual Auth user UUID as moderator. Real OAuth and two-account smoke tests remain required.

Hosted checks confirmed RLS on all three tables, no direct client writes, and no anonymous execution of submit/review/withdraw. The follow-up migration explicitly removes Supabase's default anonymous function grants. Advisor notices for private tables without policies are intentional deny-all behavior. The anonymous moderator-check helper returns false and supports the public read policy; authenticated SECURITY DEFINER functions are intentional API endpoints with internal authorization checks. See [function advisor guidance](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) and [private-table policy guidance](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

## Session-fix verification

`npm test` covers PKCE callback binding, CSRF rejection, encrypted cookie integrity and flags, refresh, user-scoped queries, and credential-free JSON using synthetic fixtures. Production activation still requires the server variables and callback allowlist above, followed by a real GitHub sign-in. No hosted configuration or database migration was changed for this fix.

## Script policy

The Next.js proxy issues a new script nonce for each HTML response. Pages render per request with private, no-store caching. The parent page blocks inline event handlers and allows the configured Cloudflare Turnstile script host. Development also permits eval for framework tooling.

The editor uses a separate sandboxed frame so sample scripts and event handlers can run without the application nonce. The preview receives draft HTML locally through a one-use MessagePort. Its response policy blocks network connections, external scripts and form submissions, and forces an opaque origin. Keep this route frameable by the application origin.

To check the policy locally, run the production server on port 3218 and run `node scripts/test-csp-http.mjs`.

## Hosted isolation verification

Use two disposable, non-moderator accounts with one known pending fixture each. For each account, confirm its own fixture is visible (count 1) and the other fixture is hidden (count 0). Anonymous reads of both pending fixtures should return 0. Use only these fixture IDs and record counts and HTTP statuses. Use local transaction tests or isolated staging data for write checks. Production verification requires project access and both fixtures.


## GitHub showcases

Apply `20261126062208_community_github_showcases.sql` **before deploying the showcase UI/API**. It adds `repository_url`, extends the license constraint, and introduces `submit_community_showcase`. The updated gallery selects this new column; deploying the app first would make gallery requests fail. Existing code submissions and their RPC signature remain supported after migration. Do not replay older migrations or repair history merely to skip this one.

Authors choose **GitHub showcase**, enter a public repository root URL, title, description, component/website type and optional tags, and upload 1–4 screenshots. They confirm permission to showcase the project and screenshots. The repository keeps its own license; showcases contain no imported code and offer no MIT export or remix. Moderators should verify public accessibility, attribution/permission and matching screenshots before approval. A link alone does not prove repository ownership.

The existing GitHub session checks, submission quotas, pending-row RLS, image ownership validation and private storage policies also cover showcases. No new OAuth scopes or keys are required. Links are HTTPS GitHub repository roots only, rendered as external links with `noopener noreferrer ugc`; repository code is never imported or executed by the server. The optional landing-page frame runs an external website in an isolated browser sandbox. Draft metadata and the sharing mode survive local restoration; screenshots must be added again and consent reconfirmed.

`npm test` applies the migration to isolated in-memory PostgreSQL and checks valid submissions, unsafe URLs, consent, image ownership, missing images, anonymous/revoked-session denial, pending isolation, approval/withdrawal image visibility, shared quotas, legacy code submissions and blocked MIT remixes of showcases. Before production release, apply the migration through the normal reviewed Supabase workflow and smoke-test a real author submission plus moderator approval. Local tests do not establish hosted migration or OAuth status.


### Automatic repository details and landing pages

Pasting a valid public GitHub repository URL triggers a debounced metadata lookup. GitHub’s repository name, description, topics and primary language suggest the title, description and up to five tags. Only empty fields are filled automatically; the explicit **Use GitHub suggestions** button applies available suggestions over existing edits. Missing descriptions, private/deleted repositories, timeouts and GitHub rate limits leave manual editing available.

The same-origin metadata endpoint calls only `api.github.com/repos/{owner}/{repo}` without user credentials or redirects, with an eight-second timeout and ten-minute Next fetch cache. No API key, extra OAuth scope or database migration is required. Unauthenticated GitHub API rate limits still apply to uncached lookups.

When GitHub’s About → Website field contains a public HTTPS URL, creation and showcase details display a landing-page frame and an **Open website** link. No deployment is inferred from the repository name. Screenshots remain required and serve as the gallery cover. The live website is loaded by the visitor’s browser, not fetched by the server. URLs with credentials, local hostnames, IP literals or nonstandard ports are rejected. The separate `/repository-preview/` wrapper has a restricted CSP and an opaque sandbox origin; its nested frame permits scripts but not same-origin access, forms, popups or top navigation. The main application CSP is unchanged. Embedding restrictions (CSP/X-Frame-Options), redirects and sandbox-incompatible sites can prevent display; the external link and uploaded screenshots remain available. Website metadata can change independently of moderation, just like the linked repository.

### Editing, private saves, and creator browsing

Apply `supabase/migrations/20261127152939_community_editing_and_bookmarks.sql`
**before deploying** the editing/saved-project UI. Preview, gallery and existing
submission APIs retain their existing columns and contracts. New edit/save
operations require this migration; deploying them first will show action errors.
Review `supabase migration list --remote` and `supabase db push --remote --dry-run`
against the intended linked project before applying pending migrations.

Owners can choose **Edit & resubmit** on a project, including rejected or withdrawn
submissions. The project keeps its ID, author, creation date and remix attribution.
Every edit returns it to `pending`, clears moderation feedback and removes it from
public browsing until approved again. Format (code vs GitHub showcase) cannot
change. Existing screenshots can be retained, reordered or removed; new images
use the same private upload policies. Local text drafts are isolated by project
and revision; new screenshots and image ordering are not persisted locally.

The edit RPC checks the active session, ownership and revision while locking the
row. Any intervening edit, review or withdrawal invalidates stale forms.
Moderation also requires the opened revision, preventing stale approvals of unseen
edits. During rollout, old clients may review only untouched revision-zero rows;
refresh onto the new deployment to review edited or previously reviewed projects. Existing
submission validators and the 5/hour, 20/day quota apply equally to edits. Invalid
edits roll back atomically. No direct project UPDATE grant is added.

Saved projects are private to the signed-in account and appear at
`/community/saved/`. Bookmark inserts require an approved project; rows are
protected by active-session ownership RLS. Saved gallery queries also require
`approved` status, so withdrawn/rejected/pending content is hidden without losing
the bookmark. Unsave remains available through the RPC for hidden projects.
Creator pages (`/community/creator/?author=...`) show only approved submissions
and the already-public GitHub username; no additional profile data is exposed.

Local verification uses the in-memory Postgres suite (`npm test`) to cover
ownership, moderation reset, stale revision rejection, image validation, quota
sharing, bookmark isolation, revoked sessions and public visibility. Authenticated
browser verification still requires a disposable GitHub-backed account.

### Project loading and browser cache

Community galleries, project details and the edit loader show skeletons while
requests are pending, with a slow-connection message after five seconds. Gallery
covers keep their aspect ratio and show a skeleton until the image loads. Pulse
and fade animations respect reduced-motion preferences.

Approved browse results and approved project details use a bounded, 30-second
in-memory cache (up to 16 responses), keyed by the full request including filters
and pagination. Concurrent identical requests share one fetch. Errors and private
project responses are not retained; My submissions, Saved projects and moderation
queries always go to the server. Signed-in detail views and the edit loader bypass
the cache so editing/review uses the current revision. No responses are saved to
localStorage, IndexedDB, or a service worker, and API HTTP no-store headers remain
unchanged. Public content can be up to 30 seconds old on repeat visits.

Account changes, logout, focus refresh, cross-tab change notifications and project
mutations clear the cache. Requests started before invalidation cannot refill it.
This enhancement requires no additional database migration.
