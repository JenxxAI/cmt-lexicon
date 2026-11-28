"use client";
import { SandboxPreview } from "./SandboxPreview";

import Link from "next/link";
import "./community-ui.css";
import { CommunitySkeleton } from "./CommunitySkeleton";
import { ProjectBookmark } from "./ProjectBookmark";
import { CommunityBrowseCard } from "./CommunityBrowseCard";
import { CommunityShell } from "./CommunityShell";
import type { ReactNode } from "react";
import { HeaderAccount } from "./HeaderAccount";
import { AuthDialog } from "./AuthDialog";
import { GitHubRepositoryPanel } from "./GitHubRepositoryPanel";
import { GitHubIcon } from "./GitHubIcon";
import { Spinner } from "./Spinner";
import {
  consumeSignIn,
  displayName,
  markSignIn,
  oauthReturnError,
  submitButtonState,
  type AuthDialogState,
} from "@/lib/community-ui";
import { useEffect, useRef, useState } from "react";
import type { CommunitySession as Session } from "@/lib/community-session";
import type { CommunityClient as SupabaseClient } from "@/lib/supabase";
import { withBasePath } from "@/lib/base-path";
import { getCommunityClient } from "@/lib/supabase";
import {
  COMMUNITY_LIMITS,
  EMPTY_DRAFT,
  communityDocument,
  downloadCommunity,
  draftError,
  githubRepositoryUrl,
  isProjectId,
  sourceError,
  type CommunityDraft,
  type CommunityProject,
  type CommunitySummary,
} from "@/lib/community";
import type { SampleLanguage, SampleSource } from "@/lib/sample-source";
import { CommunityCodeWorkspace } from "./CommunityCodeWorkspace";
import { ImageCarousel } from "./ImageCarousel";
import { previewUrlsFor } from "./previewUrlsFor";
import {
  PREVIEW_LIMITS,
  PREVIEW_MIME,
  previewAlt,
  previewPath,
} from "@/lib/community-previews";
import {
  IMPORT_TEXT_LIMIT,
  importKind,
  splitHtmlDocument,
} from "@/lib/import-files";
import { OpenFullPreview } from "./OpenFullPreview";
import { CopyButton } from "./CopyButton";
import { RequestStatus } from "./RequestStatus";
import { useDraftRecovery } from "./useDraftRecovery";
import {
  DRAFT_KEY,
  PRESERVE_DRAFT_EVENT,
  communityError,
  parseLocalDraft,
} from "@/lib/community-resilience";

type PreviewDraft = {
  id: string;
  blob?: Blob;
  path?: string;
  url: string;
  name: string;
};
type View =
  | "browse"
  | "create"
  | "edit"
  | "saved"
  | "creator"
  | "project"
  | "mine"
  | "moderate"
  | "auth";
const button = "btn btn-primary";
const secondary = "btn btn-secondary";
const field =
  "mt-2 min-h-11 w-full rounded-xl border border-rule bg-surface px-4 py-3 text-ink";
function message(error: unknown) {
  return communityError(
    error,
    typeof navigator !== "undefined" && !navigator.onLine,
  );
}
function preserveDraft() {
  return window.dispatchEvent(
    new Event(PRESERVE_DRAFT_EVENT, { cancelable: true }),
  );
}

function RepositoryLink({ url }: { url: string }) {
  const href = githubRepositoryUrl(url);
  if (!href) return null;
  return (
    <a
      className={`${secondary} mt-4 max-w-full`}
      href={href}
      target="_blank"
      rel="noopener noreferrer ugc"
      aria-label="View repository on GitHub (opens in a new tab)"
    >
      <GitHubIcon size={16} />
      View on GitHub <span aria-hidden="true">↗</span>
    </a>
  );
}

export function CommunityApp({
  view,
  children,
}: {
  view: View;
  children?: ReactNode;
}) {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [moderator, setModerator] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<AuthDialogState | null>(null);
  const authPending = useRef(false);
  const returnChecked = useRef(false);
  const [awaitingReturn, setAwaitingReturn] = useState(false);
  useEffect(() => {
    if (returnChecked.current) return;
    returnChecked.current = true;
    const failure = oauthReturnError(
      window.location.search,
      window.location.hash,
    );
    if (view !== "auth" && !failure) return;
    const started = consumeSignIn();
    if (failure)
      setDialog({
        kind: "error",
        retry: "in",
        cancelled: failure === "cancelled",
      });
    else if (started) setAwaitingReturn(true);
  }, [view]);
  useEffect(() => {
    if (!awaitingReturn) return;
    if (session) {
      setAwaitingReturn(false);
      setDialog({ kind: "signed-in", name: displayName(session.user) });
      return;
    }
    if (!ready) return;
    const timeout = window.setTimeout(() => {
      setAwaitingReturn(false);
      setDialog({ kind: "error", retry: "in", cancelled: true });
    }, 1500);
    return () => window.clearTimeout(timeout);
  }, [awaitingReturn, ready, session]);
  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (!event.persisted) return;
      consumeSignIn();
      authPending.current = false;
      setAuthBusy(false);
      setDialog((current) =>
        current?.kind === "redirecting"
          ? { kind: "error", retry: "in", cancelled: true }
          : current,
      );
    }
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  const hadSession = useRef(false);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let api: SupabaseClient | null;
    try {
      api = getCommunityClient();
    } catch {
      setError(
        "Community publishing could not be initialized. You can still edit and export locally; please report this configuration issue to the site owner.",
      );
      setReady(true);
      return;
    }
    setClient(api);
    if (!api) {
      setReady(true);
      return;
    }
    const { data: listener } = api.auth.onAuthStateChange((_event, value) => {
      if (alive) {
        if (!value && hadSession.current) {
          preserveDraft();
          setNotice(
            "Your session ended. Your editor stays open. Check the local-save status, then sign in again when ready.",
          );
        }
        if (value) setNotice("");
        hadSession.current = !!value;
        setSession(value);
      }
    });
    api.auth
      .getSession()
      .then(({ data, error }) => {
        if (!alive) return;
        setSession(data?.session ?? null);
        hadSession.current = !!data?.session;
        if (error) setError(message(error));
        setReady(true);
      })
      .catch((error) => {
        if (alive) {
          setError(message(error));
          setReady(true);
        }
      });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setModerator(client && session ? null : false);
    if (client && session)
      Promise.resolve(client.rpc("is_community_moderator"))
        .then(({ data, error }) => {
          if (alive) {
            setModerator(data === true);
            if (error) setError(message(error));
          }
        })
        .catch((error) => {
          if (alive) {
            setModerator(false);
            setError(message(error));
          }
        });
    return () => {
      alive = false;
    };
  }, [client, session]);
  async function authenticate(signOut = false) {
    if (!client || authBusy || authPending.current) return;
    if (offline) {
      setDialog({
        kind: "error",
        retry: signOut ? "out" : "in",
        detail: communityError({}, true),
      });
      return;
    }
    if (!preserveDraft()) {
      setDialog({
        kind: "error",
        retry: signOut ? "out" : "in",
        detail:
          "Your draft could not be saved. Export your code before signing in or out.",
      });
      return;
    }
    authPending.current = true;
    if (!signOut) {
      markSignIn();
      setDialog({ kind: "redirecting" });
    }
    let leaving = false;
    setAuthBusy(true);
    setError("");
    try {
      const result = signOut
        ? await client.auth.signOut()
        : await client.auth.signInWithOAuth();
      if (result.error) throw result.error;
      leaving = !signOut;
      if (signOut) {
        setNotice("");
        setDialog({ kind: "signed-out" });
      }
    } catch (error) {
      if (!signOut) consumeSignIn();
      setDialog({
        kind: "error",
        retry: signOut ? "out" : "in",
        detail: message(error),
      });
    } finally {
      if (!leaving) {
        authPending.current = false;
        setAuthBusy(false);
      }
    }
  }
  return (
    <div className="community-ui">
      <CommunityShell
        view={view}
        moderator={!!moderator}
        account={<HeaderAccount />}
      >
        {children}
        {offline && (
          <p
            role="status"
            className="mt-4 rounded-xl bg-accent-soft p-4 text-body"
          >
            You appear to be offline. Loaded glossary pages and the editor still
            work. Reconnect, then retry community requests; navigation to
            uncached pages needs internet.
          </p>
        )}
        {notice && (
          <p role="status" className="mt-4 text-body">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-red-soft p-4 text-red">
            {error}
          </p>
        )}
        {view === "create" && (
          <CommunityEditor client={client} session={session} />
        )}
        {!ready ? (
          view === "project" || view === "edit" ? (
            <CommunitySkeleton detail />
          ) : view !== "auth" && view !== "create" ? (
            <CommunitySkeleton />
          ) : (
            <RequestStatus pending>Connecting to the community…</RequestStatus>
          )
        ) : (
          <>
            {!client && (
              <div className="mt-5 rounded-2xl bg-accent-soft p-5">
                <h2 className="font-display text-xl font-bold">
                  Publishing is not connected yet
                </h2>
                <p className="mt-2 text-sm text-body">
                  You can try the editor, preview code, and export locally.
                  Sign-in, submissions, and the public library become available
                  after the site owner configures Supabase.
                </p>
              </div>
            )}

            {(view === "browse" ||
              view === "mine" ||
              view === "moderate" ||
              view === "saved" ||
              view === "creator") && (
              <CommunityGallery
                client={client}
                session={session}
                view={view}
                moderator={moderator}
              />
            )}
            {view === "edit" && (
              <CommunityEdit client={client} session={session} />
            )}
            {view === "project" && (
              <CommunityDetail
                client={client}
                session={session}
                moderator={moderator}
              />
            )}
            {view === "auth" && (
              <section className="auth-card">
                <div className="auth-emblem">
                  <GitHubIcon size={30} />
                </div>
                <p className="auth-eyebrow">Your creative space</p>
                <h2 className="font-display text-2xl font-bold">
                  {awaitingReturn
                    ? "Finishing your sign-in…"
                    : session
                      ? "You're ready to create"
                      : "A place for what you build"}
                </h2>
                <p className="auth-description">
                  {session
                    ? "Pick up your saved draft, share a new project, or see how your submissions are doing."
                    : "Sign in with GitHub to share your work and manage your submissions. You can browse and experiment without an account."}
                </p>
                <div className="auth-actions">
                  {session ? (
                    <>
                      <Link href="/community/create/" className={button}>
                        Open the editor
                      </Link>
                      <Link href="/community/mine/" className={secondary}>
                        My submissions
                      </Link>
                      <button
                        className={secondary}
                        disabled={authBusy || offline}
                        onClick={() => setDialog({ kind: "confirm-sign-out" })}
                      >
                        Sign out
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className={button}
                        disabled={authBusy || offline || awaitingReturn}
                        aria-busy={authBusy || awaitingReturn}
                        data-auth-trigger
                        onClick={() => authenticate()}
                      >
                        {authBusy || awaitingReturn ? (
                          <Spinner />
                        ) : (
                          <GitHubIcon />
                        )}
                        {awaitingReturn
                          ? "Checking your session…"
                          : authBusy
                            ? "Opening GitHub…"
                            : "Continue with GitHub"}
                      </button>
                      <Link href="/community/" className={secondary}>
                        Keep browsing
                      </Link>
                    </>
                  )}
                </div>
                <p className="auth-footnote">
                  Your saved local drafts stay in this browser.
                </p>
              </section>
            )}
          </>
        )}
      </CommunityShell>
      <AuthDialog
        state={dialog}
        pending={authBusy}
        onClose={() => setDialog(null)}
        onSignOut={() => authenticate(true)}
        onRetry={() => {
          if (dialog?.kind === "error" && dialog.retry === "out")
            setDialog({ kind: "confirm-sign-out" });
          else void authenticate();
        }}
      />
    </div>
  );
}

function CommunityGallery({
  client,
  session,
  view,
  moderator,
}: {
  client: SupabaseClient | null;
  session: Session | null;
  view: "browse" | "mine" | "moderate" | "saved" | "creator";
  moderator: boolean | null;
}) {
  const [items, setItems] = useState<CommunitySummary[]>([]);
  const [kind, setKind] = useState("all");
  const [source, setSource] = useState("all");
  const [author, setAuthor] = useState<string | null>(null);
  const publicView = view === "browse" || view === "creator";
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const initial =
      new URLSearchParams(window.location.search).get("q")?.slice(0, 100) ?? "";
    const creator =
      new URLSearchParams(window.location.search).get("author") ?? "";
    setAuthor(/^[a-zA-Z0-9-]{1,39}$/.test(creator) ? creator : "");
    setQuery(initial);
    setSearch(initial);
  }, []);
  const [page, setPage] = useState(0);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const previewUrls = previewUrlsFor(
    client,
    items.flatMap((item) => item.previews ?? []),
  );
  useEffect(() => {
    let alive = true;
    setItems([]);
    setCount(0);
    setError("");
    setLoading(false);
    if (
      !client ||
      (view === "creator" && !author) ||
      (!publicView && !session) ||
      (view === "moderate" && !moderator)
    )
      return;
    setLoading(true);
    const request = client.projects({
      view: view === "creator" ? "browse" : view,
      page,
      kind,
      search,
      source,
      ...(view === "creator" ? { author: author! } : {}),
    });
    Promise.resolve(request)
      .then(({ data, error, count }) => {
        if (!alive) return;
        if (error) setError(message(error));
        else {
          setItems((data ?? []) as unknown as CommunitySummary[]);
          setCount(count ?? 0);
        }
      })
      .catch((error) => {
        if (alive) setError(message(error));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [
    client,
    session,
    view,
    moderator,
    page,
    kind,
    search,
    source,
    author,
    publicView,
    retry,
  ]);
  if (!publicView && !session)
    return (
      <p className="my-8 text-body">
        Sign in with GitHub to see your saved projects and submissions
        {view === "moderate"
          ? " and access moderation if you are an appointed moderator"
          : ""}
        .
      </p>
    );
  if (view === "moderate" && moderator === null)
    return <RequestStatus pending>Checking moderator access…</RequestStatus>;
  if (view === "moderate" && !moderator)
    return (
      <div className="my-8 rounded-2xl bg-surface p-6">
        <h2 className="font-display text-xl font-bold">
          Moderator access required
        </h2>
        <p className="mt-2 text-body">
          Only appointed moderators can access this queue. Signing in does not
          grant moderation permissions.
        </p>
        <Link className={`${secondary} mt-4`} href="/community/">
          Back to the community
        </Link>
      </div>
    );
  return (
    <section
      className="mt-8"
      aria-label={
        view === "mine"
          ? "Your submissions"
          : view === "moderate"
            ? "Pending review"
            : "Community projects"
      }
    >
      {view === "creator" && (
        <div className="mb-6 rounded-[28px] bg-surface p-6">
          <h2 className="font-display text-2xl font-bold">
            {author ? `@${author}` : "Choose a creator from a project"}
          </h2>
          <p className="mt-2 text-body">
            Approved projects shared with the community.
          </p>
          {author && (
            <a
              className={`${secondary} mt-4`}
              href={`https://github.com/${author}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <GitHubIcon /> View GitHub profile
            </a>
          )}
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(query);
          setPage(0);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="min-w-0 flex-1 text-sm font-semibold">
          Search titles
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={field}
            maxLength={100}
            placeholder="Try a card or portfolio"
          />
        </label>
        <label className="text-sm font-semibold">
          Project type
          <select
            className={field}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All projects</option>
            <option value="component">Components</option>
            <option value="website">Website types</option>
          </select>
        </label>
        <label className="text-sm font-semibold">
          Format
          <select
            className={field}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All formats</option>
            <option value="code">Interactive demos</option>
            <option value="github">GitHub showcases</option>
          </select>
        </label>
        <button className={button}>Search</button>
      </form>
      <p role="status" className="my-4 text-sm text-muted">
        {loading
          ? ""
          : `${count} ${view === "moderate" ? "pending" : "matching"} projects`}
      </p>
      {loading && <CommunitySkeleton />}
      {error && (
        <p role="alert" className="mb-4 text-red">
          {error}
          <button
            type="button"
            className={`${secondary} ml-3`}
            onClick={() => setRetry((value) => value + 1)}
          >
            Try again
          </button>
        </p>
      )}
      {!loading && !error && items.length === 0 && (
        <div className="rounded-[28px] bg-surface p-8">
          <h2 className="font-display text-2xl font-bold">
            {view === "browse"
              ? "No projects to show yet"
              : view === "saved"
                ? "Save something that inspires you"
                : view === "creator"
                  ? "No approved projects to show"
                  : view === "mine"
                    ? "Your next idea starts here"
                    : "The review queue is clear"}
          </h2>
          <p className="mt-3 text-muted">
            {view === "browse"
              ? "Only approved submissions appear here. Try another search, or create something for the community."
              : view === "saved"
                ? "Save projects from their detail page. Only projects that are currently approved appear here."
                : view === "creator"
                  ? "Try another filter, or discover more creators in the community."
                  : "New submissions remain private until a moderator approves them."}
          </p>
          <Link
            href={
              view === "saved" || view === "creator"
                ? "/community/"
                : "/community/create/"
            }
            className={`${button} mt-5`}
          >
            {view === "saved" || view === "creator"
              ? "Browse projects"
              : "Create a project"}
          </Link>
        </div>
      )}
      <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {items.map((item) =>
          publicView || view === "saved" ? (
            <CommunityBrowseCard
              key={item.id}
              id={item.id}
              title={item.title}
              cover={
                item.previews?.[0] ? previewUrls[item.previews[0]] : undefined
              }
            />
          ) : (
            <li key={item.id} className="min-w-0 rounded-[28px] bg-surface">
              {(item.previews ?? []).length > 0 && (
                <div className="p-3 pb-0">
                  <ImageCarousel
                    label={`${item.title} preview images`}
                    href={`/community/project/?id=${item.id}`}
                    slides={item.previews.map((path, position) => ({
                      src: previewUrls[path],
                      alt: previewAlt(
                        item.title,
                        position,
                        item.previews.length,
                      ),
                    }))}
                  />
                </div>
              )}
              <div className="p-6">
                <p className="font-mono text-xs uppercase text-accent-deep">
                  {item.kind === "website" ? "Website type" : "Component"} ·{" "}
                  {item.status}
                </p>
                <h2 className="mt-3 break-words font-display text-2xl font-bold">
                  <Link
                    className="inline-flex min-h-11 items-center hover:text-accent-deep"
                    href={`/community/project/?id=${item.id}`}
                  >
                    {item.title}
                  </Link>
                </h2>
                <p className="mt-2 break-words text-sm text-body">
                  {item.description}
                </p>
                <p className="mt-4 text-sm text-muted">
                  By @{item.author} ·{" "}
                  {item.repository_url ? "GitHub showcase" : "MIT"}
                </p>
                <ul aria-label="Tags" className="mt-3 flex flex-wrap gap-2">
                  {item.tags.map((tag) => (
                    <li
                      key={tag}
                      className="rounded-full bg-paper px-3 py-1 text-xs text-muted"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/community/project/?id=${item.id}`}
                  className={`${secondary} mt-5`}
                >
                  {item.repository_url
                    ? "View showcase →"
                    : "View code & preview →"}
                </Link>
                {item.repository_url && (
                  <div>
                    <RepositoryLink url={item.repository_url} />
                  </div>
                )}
              </div>
            </li>
          ),
        )}
      </ul>
      <div className="mt-6 flex gap-3">
        <button
          className={secondary}
          disabled={page === 0 || loading}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </button>
        <button
          className={secondary}
          disabled={(page + 1) * 12 >= count || loading}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}

function CommunityPreview({
  source,
  title,
  fill = false,
}: {
  source: SampleSource;
  title: string;
  /** Stretch to the workspace height (editor layout) instead of a fixed 500px frame. */
  fill?: boolean;
}) {
  const [document, setDocument] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    setDocument(null);
  }, [source.html, source.css, source.js]);
  function start() {
    try {
      setDocument(communityDocument(source, title));
      setRun((count) => count + 1);
      setError("");
    } catch (error) {
      setDocument(null);
      setError(message(error));
    }
  }
  return (
    <section
      className="preview-frame"
      data-fill={fill || undefined}
      aria-label="Project preview"
    >
      <div className="preview-bar">
        <p className="preview-address" title={title}>
          <span
            className="preview-dot"
            data-live={!!document || undefined}
            aria-hidden="true"
          />
          <span className="truncate">
            <span className="preview-label">Preview · </span>
            {document ? "Running" : "Stopped"}
          </span>
        </p>
        {document ? (
          <>
            <button
              type="button"
              className="btn btn-secondary preview-action"
              onClick={start}
              aria-label="Reload preview"
            >
              <span aria-hidden="true">↻</span>
              <span className="preview-label">Reload</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary preview-action"
              onClick={() => setDocument(null)}
              aria-label="Stop preview"
            >
              <span aria-hidden="true">■</span>
              <span className="preview-label">Stop</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-primary preview-action"
            onClick={start}
          >
            <span aria-hidden="true">▶</span> Run
          </button>
        )}
        <OpenFullPreview
          title={title}
          getDocument={() => communityDocument(source, title)}
          className="btn btn-secondary preview-action"
        >
          <span aria-hidden="true">↗</span>
          <span className="preview-label">Open</span>
        </OpenFullPreview>
      </div>
      <p className="preview-note">
        Runs only when you choose. External scripts, fetch requests, embedded
        pages, popups and form submissions are blocked. Stop or reload the page
        if a sample misbehaves.
      </p>
      {error && (
        <p role="alert" className="px-4 pb-3 text-red">
          {error}
        </p>
      )}
      {document ? (
        <SandboxPreview
          key={run}
          title={`Preview: ${title}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={document}
          className="preview-iframe"
        />
      ) : (
        <div className="preview-empty">
          <span aria-hidden="true" className="preview-play">
            ▶
          </span>
          Select Run to see this project here.
        </div>
      )}
    </section>
  );
}

function CommunityEdit({
  client,
  session,
}: {
  client: SupabaseClient | null;
  session: Session | null;
}) {
  const [project, setProject] = useState<CommunityProject | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setProject(null);
    setError("");
    if (!client || !session) return;
    let alive = true;
    const id = new URLSearchParams(window.location.search).get("id");
    if (!isProjectId(id)) {
      setError("Choose a project from My submissions.");
      return;
    }
    client
      .project(id, true)
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data || data.owner_id !== session.user.id)
          setError("This project is unavailable for editing.");
        else setProject(data);
      })
      .catch(() => {
        if (alive) setError("Could not load your project. Refresh to retry.");
      });
    return () => {
      alive = false;
    };
  }, [client, session]);
  if (!session)
    return (
      <p className="my-8 text-body">
        Sign in with the owning GitHub account to edit this project.
      </p>
    );
  if (error)
    return (
      <p role="alert" className="my-8 text-red">
        {error}
      </p>
    );
  if (!project || project.owner_id !== session.user.id)
    return <CommunitySkeleton detail />;
  return (
    <CommunityEditor
      key={`${project.id}:${session.user.id}`}
      client={client}
      session={session}
      initial={project}
    />
  );
}

function CommunityEditor({
  client,
  session,
  initial,
}: {
  client: SupabaseClient | null;
  session: Session | null;
  initial?: CommunityProject;
}) {
  const [draft, setDraft] = useState<CommunityDraft>(() =>
    initial
      ? {
          html: initial.html,
          css: initial.css,
          js: initial.js,
          title: initial.title,
          description: initial.description,
          kind: initial.kind,
          tags: initial.tags,
          submissionType: initial.repository_url ? "github" : "code",
          repositoryUrl: initial.repository_url ?? "",
          licenseAccepted: false,
          remixOf: initial.remix_of,
        }
      : { ...EMPTY_DRAFT, tags: [] },
  );
  const storageKey = initial
    ? `${DRAFT_KEY}:edit:${initial.id}:${initial.revision}`
    : DRAFT_KEY;
  const [serverRevision, setServerRevision] = useState(initial?.revision ?? 0);
  const showcase = draft.submissionType === "github";
  const [tagText, setTagText] = useState(initial?.tags.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitPending = useRef(false);
  const [error, setError] = useState("");
  const [descriptionAttempted, setDescriptionAttempted] = useState(false);
  const [status, setStatus] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const revision = useRef(0);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const descriptionLength = draft.description.trim().length;
  const descriptionInvalid = descriptionLength < 20 || descriptionLength > 600;
  const descriptionError =
    descriptionAttempted && descriptionInvalid
      ? "Use a description between 20 and 600 characters."
      : "";
  const recovery = useDraftRecovery(draft, setDraft, setTagText, storageKey);
  const [images, setImages] = useState<PreviewDraft[]>(
    () =>
      initial?.previews.map((path, index) => ({
        id: path,
        path,
        url: "",
        name: `Screenshot ${index + 1}`,
      })) ?? [],
  );
  const existingUrls = previewUrlsFor(client, initial?.previews ?? []);
  const imagesRef = useRef<PreviewDraft[]>([]);
  imagesRef.current = images;
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  useEffect(
    () => () =>
      imagesRef.current.forEach((image) => URL.revokeObjectURL(image.url)),
    [],
  );
  function change(next: Partial<CommunityDraft>) {
    revision.current++;
    recovery.markDirty();
    setDraft((old) => ({ ...old, ...next }));
    setSubmitted(null);
    setError("");
  }
  useEffect(() => {
    if (initial) return;
    const id = new URL(window.location.href).searchParams.get("remix");
    if (!id || !client || recovery.restoredRemix.current === id) return;
    if (!isProjectId(id)) {
      setError("Invalid original project.");
      return;
    }
    const version = revision.current;
    let alive = true;
    Promise.resolve(client.project(id))
      .then(({ data, error }) => {
        if (!alive || version !== revision.current) return;
        if (error) {
          setError("The original project is unavailable.");
          return;
        }
        const project = data as CommunityProject;
        if (project.repository_url) {
          setError(
            "GitHub showcases use their repository's license and cannot be remixed here.",
          );
          return;
        }
        recovery.markDirty();
        setDraft({
          html: project.html,
          css: project.css,
          js: project.js,
          title: `Remix: ${project.title}`.slice(0, 80),
          description: project.description,
          kind: project.kind,
          tags: project.tags,
          licenseAccepted: false,
          remixOf: project.id,
        });
        setTagText(project.tags.join(", "));
        setStatus(
          `Remixing a project by @${project.author}. Attribution is kept with your submission.`,
        );
      })
      .catch((error) => {
        if (alive && version === revision.current) setError(message(error));
      });
    return () => {
      alive = false;
    };
  }, [client]);
  function removeImage(id: string) {
    setImages((old) => {
      old
        .filter((image) => image.id === id)
        .forEach((image) => URL.revokeObjectURL(image.url));
      return old.filter((image) => image.id !== id);
    });
    setSubmitted(null);
  }
  function moveImage(id: string, delta: number) {
    setImages((old) => {
      const from = old.findIndex((image) => image.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= old.length) return old;
      const next = [...old];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setSubmitted(null);
  }
  async function importFiles(files: File[]) {
    if (!files.length) return;
    setImporting(true);
    setError("");
    const version = revision.current;
    const notes: string[] = [];
    const problems: string[] = [];
    const code: Partial<Record<"html" | "css" | "js", string[]>> = {};
    const pictures: File[] = [];
    for (const file of files) {
      const kind = importKind(file);
      if (!kind)
        problems.push(
          `${file.name}: not an HTML, CSS, JavaScript, PNG, JPEG or WebP file.`,
        );
      else if (kind === "image") pictures.push(file);
      else if (showcase)
        problems.push(
          `${file.name}: choose a PNG, JPEG or WebP screenshot for a GitHub showcase.`,
        );
      else if (file.size > IMPORT_TEXT_LIMIT)
        problems.push(`${file.name}: larger than 100 KB.`);
      else {
        try {
          const text = await file.text();
          if (kind === "html") {
            const parts = splitHtmlDocument(text);
            (code.html ??= []).push(parts.source.html);
            if (parts.source.css) (code.css ??= []).push(parts.source.css);
            if (parts.source.js) (code.js ??= []).push(parts.source.js);
            notes.push(...parts.warnings);
          } else (code[kind] ??= []).push(text);
        } catch {
          problems.push(`${file.name}: could not be read.`);
        }
      }
    }
    const next: Partial<CommunityDraft> = {};
    for (const key of ["html", "css", "js"] as const)
      if (code[key]?.length) next[key] = code[key]!.join("\n\n");
    const imported = Object.keys(next).map((key) => key.toUpperCase());
    if (imported.length && version === revision.current) change(next);
    else if (imported.length)
      problems.push(
        "Your newer edits were kept; import again to replace them.",
      );
    let added = 0;
    for (const file of pictures) {
      if (imagesRef.current.length + added >= PREVIEW_LIMITS.maxImages) {
        problems.push(
          `${file.name}: up to ${PREVIEW_LIMITS.maxImages} preview images.`,
        );
        continue;
      }
      try {
        const { prepareImage } = await import("@/lib/image-resize");
        const blob = await prepareImage(file);
        const id = crypto.randomUUID();
        setImages((old) => [
          ...old,
          { id, blob, url: URL.createObjectURL(blob), name: file.name },
        ]);
        imagesRef.current = [
          ...imagesRef.current,
          { id, blob, url: "", name: file.name },
        ];
        added++;
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    setSubmitted(null);
    const done = [
      imported.length &&
        `replaced the ${imported.join(", ")} ${imported.length > 1 ? "tabs" : "tab"}`,
      added && `added ${added} preview ${added > 1 ? "images" : "image"}`,
    ].filter(Boolean);
    setStatus(
      done.length
        ? `Imported: ${done.join(" and ")}.${notes.length ? " " + notes.join(" ") : ""}`
        : "",
    );
    if (problems.length) setError(problems.join(" "));
    setImporting(false);
  }
  async function format() {
    const size = sourceError(draft);
    if (size) {
      setError(size);
      return;
    }
    setBusy(true);
    setError("");
    const version = revision.current;
    try {
      const { formatSample } = await import("@/lib/format-sample");
      const formatted = await formatSample(draft);
      if (version === revision.current) {
        recovery.markDirty();
        setDraft((old) => ({ ...old, ...formatted }));
        setStatus("Code formatted with Prettier.");
      } else setStatus("Newer edits kept. Format again when ready.");
    } catch (error) {
      if (version === revision.current) setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  function load() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setStatus("No saved local draft yet.");
        return;
      }
      const value = parseLocalDraft(raw);
      revision.current++;
      recovery.markRestored();
      setDraft(value);
      setTagText(value.tags.join(", "));
      setStatus(
        "Local draft restored. Confirm sharing permission before submitting.",
      );
      setSubmitted(null);
    } catch {
      setError(
        "This saved draft could not be loaded. You can start a new project.",
      );
    }
  }
  async function submit() {
    if (submitPending.current || busy || importing || submitted) return;
    const invalid = draftError(draft);
    if (invalid) {
      setDescriptionAttempted(true);
      if (invalid === "Use a description between 20 and 600 characters.") {
        setError("");
        descriptionInput.current?.focus();
        descriptionInput.current?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "instant"
            : "smooth",
          block: "center",
        });
      } else {
        setError(invalid);
      }
      return;
    }
    if (showcase && !images.length) {
      setError("Add at least one screenshot for your showcase.");
      return;
    }
    if (!client || !session) {
      setError(
        "Sign in with GitHub before submitting. Save your local draft before signing in.",
      );
      return;
    }
    submitPending.current = true;
    setSubmitting(true);
    setError("");
    const submittedRevision = revision.current;
    const uploaded: string[] = [];
    const paths: string[] = [];
    try {
      for (const image of images) {
        if (image.path) {
          paths.push(image.path);
          continue;
        }
        if (!image.blob) continue;
        const path = previewPath(
          session.user.id,
          crypto.randomUUID(),
          image.blob.type,
        );
        const { error } = await client.uploadPreview(path, image.blob);
        if (error) throw error;
        uploaded.push(path);
        paths.push(path);
      }
      const { data, error } = initial
        ? await client.rpc("edit_community_project", {
            p_id: initial.id,
            p_revision: serverRevision,
            p_title: draft.title.trim(),
            p_description: draft.description.trim(),
            p_kind: draft.kind,
            p_tags: [...new Set(draft.tags)],
            p_html: draft.html,
            p_css: draft.css,
            p_js: draft.js,
            p_repository_url: showcase
              ? githubRepositoryUrl(draft.repositoryUrl ?? "")
              : null,
            p_permission_accepted: draft.licenseAccepted,
            p_previews: paths,
          })
        : showcase
          ? await client.rpc("submit_community_showcase", {
              p_title: draft.title.trim(),
              p_description: draft.description.trim(),
              p_kind: draft.kind,
              p_tags: [...new Set(draft.tags)],
              p_repository_url: githubRepositoryUrl(draft.repositoryUrl ?? ""),
              p_permission_accepted: draft.licenseAccepted,
              p_previews: paths,
            })
          : await client.rpc("submit_community_project", {
              p_title: draft.title.trim(),
              p_description: draft.description.trim(),
              p_kind: draft.kind,
              p_tags: [...new Set(draft.tags)],
              p_html: draft.html,
              p_css: draft.css,
              p_js: draft.js,
              p_license_accepted: draft.licenseAccepted,
              p_remix_of: draft.remixOf,
              p_previews: paths,
            });
      if (error) {
        // Nothing references these files yet, so the owner policy lets us delete them.
        if (uploaded.length)
          await client.removePreviews(uploaded).catch(() => {});
        setError(message(error));
      } else {
        if (initial) setServerRevision((value) => value + 1);
        if (submittedRevision === revision.current) {
          setSubmitted(String(data));
          setStatus(
            "Submitted for review. Only you and moderators can see it until it is approved.",
          );
        } else {
          setStatus(
            "The earlier version was submitted for review. Your newer edits have not been submitted; view the earlier version in My submissions.",
          );
        }
      }
    } catch (error) {
      if (uploaded.length)
        await client.removePreviews(uploaded).catch(() => {});
      setError(message(error));
    } finally {
      submitPending.current = false;
      setSubmitting(false);
    }
  }
  const submitState = submitButtonState({
    submitting,
    busy,
    submitted: !!submitted,
    connected: !!client,
    signedIn: !!session,
  });
  return (
    <div className="mt-8">
      <p className="mb-4 text-xs text-muted">
        Drafts are stored only in this browser, including on shared devices. Do
        not include secrets. Use Remove saved copy to clear the stored draft.
      </p>
      {initial && (
        <p
          role="status"
          className="mb-5 rounded-2xl bg-accent-soft p-5 text-body"
        >
          Editing {initial.title}. Submitting changes removes this project from
          public browsing until it is approved again. Its link stays the same.
        </p>
      )}
      <fieldset
        className="mb-5 rounded-[28px] bg-surface p-6"
        disabled={submitting || importing || !!initial}
      >
        <legend className="px-2 font-display text-lg font-bold">
          How would you like to share?
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["code", "github"] as const).map((mode) => (
            <label
              key={mode}
              className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors ${showcase === (mode === "github") ? "border-accent-deep bg-accent-soft" : "border-rule bg-surface"}`}
            >
              <input
                type="radio"
                name="submission-type"
                value={mode}
                checked={showcase === (mode === "github")}
                className="mt-1 size-5 shrink-0 accent-accent"
                onChange={() =>
                  change({ submissionType: mode, licenseAccepted: false })
                }
              />
              <span>
                <span className="flex items-center gap-2 font-semibold">
                  {mode === "github" && <GitHubIcon size={16} />}
                  {mode === "github" ? "GitHub showcase" : "Interactive code"}
                </span>
                <span className="mt-1 block text-sm text-body">
                  {mode === "github"
                    ? "Share your repository with screenshots. No code upload needed."
                    : "Build, preview, and share HTML, CSS, and JavaScript."}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <RequestStatus pending={busy}>Working on your project…</RequestStatus>
      <div className="grid gap-5 rounded-[28px] bg-surface p-6 md:grid-cols-2">
        {showcase && (
          <label className="text-sm font-semibold md:col-span-2">
            GitHub repository URL
            <input
              type="url"
              className={field}
              value={draft.repositoryUrl ?? ""}
              maxLength={180}
              onChange={(event) =>
                change({ repositoryUrl: event.target.value })
              }
              placeholder="https://github.com/owner/repository"
              aria-describedby="repository-help"
              autoCapitalize="none"
              spellCheck={false}
            />
            <span
              id="repository-help"
              className="mt-2 block text-sm font-normal text-muted"
            >
              Link to a public repository you own or have permission to
              showcase. We suggest details from GitHub and preview its public
              Website link when available. Your edits and the repository’s
              license are kept.
            </span>
          </label>
        )}
        <label className="text-sm font-semibold">
          Project title
          <input
            className={field}
            maxLength={80}
            value={draft.title}
            onChange={(event) => change({ title: event.target.value })}
            placeholder="Give your creation a clear name"
          />
        </label>
        <label className="text-sm font-semibold">
          Project type
          <select
            className={field}
            value={draft.kind}
            onChange={(event) =>
              change({ kind: event.target.value as CommunityDraft["kind"] })
            }
          >
            <option value="component">UI component</option>
            <option value="website">Website type</option>
          </select>
        </label>
        <label className="text-sm font-semibold md:col-span-2">
          Description
          <textarea
            ref={descriptionInput}
            className={field}
            rows={3}
            maxLength={600}
            value={draft.description}
            onChange={(event) => change({ description: event.target.value })}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={`community-description-hint${descriptionError ? " community-description-error" : ""}`}
            placeholder="What does it do, and when would someone use it? (20–600 characters)"
          />
          <span
            id="community-description-hint"
            className={`mt-2 block text-xs ${descriptionError ? "text-red" : "text-muted"}`}
          >
            {descriptionLength}/600 characters · 20 minimum
          </span>
          {descriptionError && (
            <span
              id="community-description-error"
              role="alert"
              className="mt-1 block rounded-lg bg-red-soft px-3 py-2 text-sm font-medium text-red"
            >
              {descriptionError}
            </span>
          )}
        </label>
        <label className="text-sm font-semibold md:col-span-2">
          Tags (comma separated, up to 5)
          <input
            className={field}
            maxLength={164}
            value={tagText}
            onChange={(event) => {
              setTagText(event.target.value);
              change({
                tags: event.target.value
                  .split(",")
                  .map((tag) => tag.trim().toLowerCase())
                  .filter(Boolean),
              });
            }}
            placeholder="navigation, responsive, minimal"
          />
        </label>
      </div>
      {showcase && (
        <GitHubRepositoryPanel
          repository={draft.repositoryUrl ?? ""}
          onSuggestions={(suggestions, replace) => {
            const next: Partial<CommunityDraft> = {};
            if (suggestions.title && (replace || !draft.title.trim()))
              next.title = suggestions.title;
            if (
              suggestions.description &&
              (replace || !draft.description.trim())
            )
              next.description = suggestions.description;
            if (suggestions.tags.length && (replace || !tagText.trim())) {
              next.tags = suggestions.tags;
              setTagText(suggestions.tags.join(", "));
            }
            if (Object.keys(next).length) change(next);
          }}
        />
      )}
      <section
        aria-labelledby="previews-heading"
        className="mt-4 rounded-[28px] bg-surface p-6"
      >
        <h2 id="previews-heading" className="font-display text-xl font-bold">
          {showcase
            ? "Give your project a cover"
            : "Import your work & show it off"}
        </h2>
        {showcase ? (
          <p className="mt-2 text-sm text-body">
            Add 1–4 screenshots of your project. The first is your cover. Use
            PNG, JPEG or WebP; images are resized and location data is removed.
            Screenshots stay private until your showcase is approved. Add them
            again when restoring a saved draft.
          </p>
        ) : (
          <p className="mt-2 text-sm text-body">
            Import an <code>.html</code> page (its styles and scripts are split
            into the tabs below), or separate <code>.css</code> /{" "}
            <code>.js</code> files. Add up to {PREVIEW_LIMITS.maxImages}{" "}
            screenshots of the component or your site&apos;s landing page. They
            appear on your project card; more than one becomes a swipeable
            carousel, and the first is the cover. Images are resized in your
            browser and location data is removed. They stay private until a
            moderator approves the project.
          </p>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          accept={
            showcase
              ? PREVIEW_MIME.join(",")
              : `.html,.htm,.css,.js,.mjs,${PREVIEW_MIME.join(",")}`
          }
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            void importFiles(files);
          }}
        />
        <button
          type="button"
          className={`${secondary} mt-4`}
          disabled={importing || submitting}
          aria-busy={importing}
          onClick={() => fileInput.current?.click()}
        >
          {importing && <Spinner />}
          {showcase ? "Add screenshots" : "Import files or screenshots"}
        </button>
        {images.length > 0 && (
          <ul
            aria-label="Preview images"
            className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {images.map((image, position) => (
              <li key={image.id} className="min-w-0 rounded-2xl bg-paper p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                <img
                  src={image.path ? existingUrls[image.path] : image.url}
                  alt={previewAlt(draft.title, position, images.length)}
                  className="aspect-[16/10] w-full rounded-xl object-cover"
                />
                <p className="mt-2 truncate text-xs text-muted">
                  {position === 0 ? "Cover · " : ""}
                  {image.name}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={position === 0 || submitting}
                    aria-label={`Move ${image.name} earlier`}
                    onClick={() => moveImage(image.id, -1)}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={position === images.length - 1 || submitting}
                    aria-label={`Move ${image.name} later`}
                    onClick={() => moveImage(image.id, 1)}
                  >
                    →
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={submitting}
                    aria-label={`Remove ${image.name}`}
                    onClick={() => removeImage(image.id)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {images.length > 0 && (
          <p className="mt-3 text-sm text-muted">
            New screenshots and image ordering are not saved with local drafts.
            Submit them before leaving this page.
          </p>
        )}
      </section>
      <div className="my-4 flex flex-wrap gap-2">
        <button className={secondary} onClick={recovery.forget}>
          Remove saved copy
        </button>
        {!showcase && (
          <button
            className={secondary}
            disabled={busy || submitting}
            onClick={format}
          >
            Format with Prettier
          </button>
        )}
        <button className={secondary} onClick={load}>
          Load local draft
        </button>
        {!showcase && (
          <button
            className={secondary}
            onClick={() => {
              try {
                downloadCommunity(draft, draft.title || "My project");
              } catch (error) {
                setError(message(error));
              }
            }}
          >
            Export HTML
          </button>
        )}
      </div>
      {showcase ? (
        <div className="rounded-[28px] bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold">
              Your showcase draft
            </h2>
            <button
              type="button"
              className={secondary}
              onClick={recovery.saveNow}
            >
              Save draft
            </button>
          </div>
          <p role="status" className="mt-2 text-sm text-muted">
            {recovery.saveStatus}
          </p>
          <p className="mt-4 font-semibold break-words">
            {draft.title || "Your project title"}
          </p>
          <p className="mt-2 text-sm text-body break-words">
            {draft.description ||
              "Tell the community what you built and what makes it useful."}
          </p>
          {draft.repositoryUrl && <RepositoryLink url={draft.repositoryUrl} />}
        </div>
      ) : (
        <CommunityCodeWorkspace
          source={draft}
          title={draft.title}
          unsaved={recovery.unsaved}
          saveStatus={recovery.saveStatus}
          onSave={recovery.saveNow}
          onChange={(language, value) => change({ [language]: value })}
          preview={
            <CommunityPreview
              fill
              source={draft}
              title={draft.title || "Your project"}
            />
          }
        />
      )}
      <div className="mt-6 rounded-[28px] bg-surface p-6">
        <label className="flex min-h-11 items-start gap-3 text-sm text-body">
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0 accent-accent"
            checked={draft.licenseAccepted}
            onChange={(event) =>
              change({ licenseAccepted: event.target.checked })
            }
          />
          <span>
            {showcase
              ? "I own this project or have permission to showcase it and these screenshots. The repository’s own license applies; this does not relicense its code."
              : "I own this code or have permission to share it, and agree to share it under the MIT license. I have checked keyboard access, readable contrast, and mobile layout."}
          </span>
        </label>
        <p className="my-4 text-sm text-muted">
          Submissions require approval before publication. Limit:{" "}
          {COMMUNITY_LIMITS.hourlySubmissions} per hour and{" "}
          {COMMUNITY_LIMITS.dailySubmissions} per day per account. Never include
          API keys or private information.
        </p>
        <button
          className={button}
          disabled={submitState.disabled || importing}
          aria-busy={submitState.busy}
          onClick={submit}
        >
          {submitting && <Spinner />}
          {initial && !submitting && !submitted && session
            ? "Submit changes for review"
            : submitState.label}
        </button>
        {!session && (
          <p className="mt-3 text-sm text-muted">
            Check the local-save status above, then sign in with GitHub. You can
            {showcase
              ? "keep editing your showcase without signing in."
              : "keep editing or export without signing in."}
          </p>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="mt-4 break-words rounded-xl bg-red-soft p-4 text-red"
        >
          {error}
        </p>
      )}
      <p role="status" className="mt-4 text-sm text-body">
        {submitted && <span aria-hidden="true">✓ </span>}
        {status}
      </p>
      {submitted && (
        <Link
          className={`${secondary} mt-3`}
          href={`/community/project/?id=${submitted}`}
        >
          View your pending submission
        </Link>
      )}
    </div>
  );
}

function CommunityDetail({
  client,
  session,
  moderator,
}: {
  client: SupabaseClient | null;
  session: Session | null;
  moderator: boolean | null;
}) {
  const [project, setProject] = useState<CommunityProject | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [active, setActive] = useState<SampleLanguage>("html");
  const previewUrls = previewUrlsFor(client, project?.previews ?? []);
  useEffect(() => {
    setProject(null);
    setError("");
    setLoading(false);
    if (!client) return;
    const id = new URL(window.location.href).searchParams.get("id");
    if (!isProjectId(id)) {
      setError("Choose a project from the community library.");
      return;
    }
    let alive = true;
    setLoading(true);
    Promise.resolve(client.project(id, !!session))
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setError(message(error));
        else setProject(data as CommunityProject);
      })
      .catch((error) => {
        if (alive) setError(message(error));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [client, session, refresh]);
  async function action(decision: "approved" | "rejected" | "withdrawn") {
    if (!client || !project) return;
    setBusy(true);
    setError("");
    try {
      const result =
        decision === "withdrawn"
          ? await client.rpc("withdraw_community_project", { p_id: project.id })
          : await client.rpc("review_community_project", {
              p_id: project.id,
              p_decision: decision,
              p_note: note,
              p_revision: project.revision,
            });
      if (result.error) setError(message(result.error));
      else {
        setStatus(`Project ${decision}.`);
        setRefresh((value) => value + 1);
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  if (!project)
    return (
      <div className="my-8 rounded-2xl bg-surface p-6">
        {loading && <CommunitySkeleton detail />}
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        {!client && <p>Connect Supabase to view community submissions.</p>}
        {error && (
          <button
            className={`${secondary} mt-4 mr-3`}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Try again
          </button>
        )}
        <Link className={`${secondary} mt-4`} href="/community/">
          Back to the community
        </Link>
      </div>
    );
  return (
    <article className="mt-8">
      <RequestStatus pending={busy}>Saving your decision…</RequestStatus>
      <p role="status" className="mb-4 text-sm text-body">
        {status}
      </p>
      <div className="rounded-[28px] bg-surface p-6">
        <p className="font-mono text-xs uppercase text-accent-deep">
          {project.repository_url ? "GitHub showcase" : project.kind} ·{" "}
          {project.status}
        </p>
        <h2 className="mt-3 break-words font-display text-3xl font-bold">
          {project.title}
        </h2>
        <p className="mt-3 break-words text-body">{project.description}</p>
        <p className="mt-4 text-sm text-muted">
          By{" "}
          <Link
            className="underline underline-offset-4"
            href={`/community/creator/?author=${encodeURIComponent(project.author)}`}
          >
            @{project.author}
          </Link>{" "}
          ·{" "}
          {project.repository_url
            ? "Repository license applies"
            : "Shared under MIT"}
        </p>
        {project.repository_url && (
          <RepositoryLink url={project.repository_url} />
        )}
        {project.remix_of && (
          <a
            className={`${secondary} mt-3`}
            href={withBasePath(`/community/project/?id=${project.remix_of}`)}
          >
            View original project
          </a>
        )}
        {project.review_note && (
          <p className="mt-4 break-words text-body">
            Review note: {project.review_note}
          </p>
        )}
      </div>
      {project.repository_url && (
        <GitHubRepositoryPanel repository={project.repository_url} />
      )}
      {project.previews?.length > 0 && (
        <div className="mt-4 rounded-[28px] bg-surface p-3">
          <ImageCarousel
            label={`${project.title} preview images`}
            fit="contain"
            aspect="aspect-[16/10] max-h-[32rem]"
            slides={project.previews.map((path, position) => ({
              src: previewUrls[path],
              alt: previewAlt(project.title, position, project.previews.length),
            }))}
          />
        </div>
      )}
      {!project.repository_url && (
        <>
          <div className="mt-4">
            <CommunityPreview source={project} title={project.title} />
          </div>
          <div className="my-4 flex flex-wrap gap-2">
            <Link
              className={button}
              href={`/community/create/?remix=${project.id}`}
            >
              Remix this project
            </Link>
            <button
              className={secondary}
              onClick={() => {
                try {
                  downloadCommunity(project, project.title, project.author);
                } catch (error) {
                  setError(message(error));
                }
              }}
            >
              Export HTML
            </button>
            <CopyButton
              text={project[active]}
              label={`Copy ${active.toUpperCase()}`}
            />
          </div>
          <div className="rounded-2xl bg-code p-4 text-surface">
            <div className="mb-3 flex gap-2">
              {(["html", "css", "js"] as const).map((key) => (
                <button
                  key={key}
                  className="min-h-11 rounded-lg px-4 font-mono text-sm aria-pressed:bg-body"
                  aria-pressed={active === key}
                  onClick={() => setActive(key)}
                >
                  {key.toUpperCase()}
                </button>
              ))}
            </div>
            <pre
              tabIndex={0}
              aria-label={`${active.toUpperCase()} source`}
              className="max-h-96 overflow-auto font-mono text-xs leading-6"
            >
              {project[active]}
            </pre>
          </div>
        </>
      )}
      {session?.user.id === project.owner_id && (
        <Link
          className={`${secondary} mt-5 mr-3`}
          href={`/community/edit/?id=${project.id}`}
        >
          Edit & resubmit
        </Link>
      )}
      {project.status === "approved" && (
        <ProjectBookmark
          key={`${project.id}:${session?.user.id ?? "guest"}`}
          client={client}
          session={session}
          id={project.id}
        />
      )}
      {session?.user.id === project.owner_id &&
        project.status !== "withdrawn" && (
          <button
            disabled={busy}
            className={`${secondary} mt-5`}
            onClick={() => action("withdrawn")}
          >
            Withdraw submission
          </button>
        )}
      {moderator &&
        (project.status === "pending" || project.status === "approved") && (
          <section
            className="mt-6 rounded-[28px] bg-surface p-6"
            aria-label="Moderation"
          >
            <h3 className="font-display text-xl font-bold">
              Review this submission
            </h3>
            <p className="my-3 text-sm text-body">
              {project.repository_url
                ? "Check that the repository is publicly accessible, the submitter has permission to showcase it, and the screenshots match. Review licensing and prohibited content. Approval publishes the link and screenshots, not the repository code."
                : "Review the source before running it. Check originality, licensing, accessibility, prohibited behavior, and the mobile layout. Approval makes the code public."}
            </p>
            <label className="text-sm font-semibold">
              Note to the author (shown when rejected)
              <textarea
                className={field}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <div className="mt-4 flex gap-3">
              {project.status === "pending" && (
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => action("approved")}
                >
                  Approve &amp; publish
                </button>
              )}
              <button
                disabled={busy}
                className={secondary}
                onClick={() => action("rejected")}
              >
                {project.status === "approved" ? "Unpublish" : "Reject"}
              </button>
            </div>
          </section>
        )}
      {error && (
        <p role="alert" className="mt-4 text-red">
          {error}
        </p>
      )}
    </article>
  );
}
