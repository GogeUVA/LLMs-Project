import {
  createConversationGateway,
  type ConversationGateway,
} from "./conversationGateway";
import NutritionDiary from "./NutritionDiary";
import LogMeal from "./LogMeal";
import { createDiaryGateway, type DiaryGateway } from "./diaryGateway";
import type { MenuItemRecord } from "./components/RecommendationDetails";
const defaultDiary = supabaseClient
  ? createDiaryGateway(supabaseClient)
  : undefined;
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Landing from "./Landing";
import { ApiRequestContext, createApiRequest } from "./apiRequest";
import MealRequest from "./MealRequest";
import Profile from "./Profile";
import Account from "./Account";
import {
  defaultAccount,
  supabaseClient,
  type AccountGateway,
} from "./accountGateway";
import { emptyProfile, loadProfile, type ProfileDraft } from "./profileStorage";
import { useAccount } from "./useAccount";

import Onboarding from "./Onboarding";
import { useOnboarding } from "./useOnboarding";
import {
  createOnboardingGateway,
  type OnboardingGateway,
} from "./onboardingGateway";
const defaultConversations = supabaseClient
  ? createConversationGateway(supabaseClient)
  : undefined;
const defaultOnboarding = supabaseClient
  ? createOnboardingGateway(supabaseClient)
  : undefined;

function subscribeToNavigation(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const protectedPages = new Set(["#chat", "#profile", "#nutrition"]);
const returnDestinationKey = "hoos-eating.return-destination";

function currentPage() {
  return window.location.hash;
}

export default function App({
  account = defaultAccount,
  diary = defaultDiary,
  onboarding = account === defaultAccount ? defaultOnboarding : undefined,
  conversations = account === defaultAccount ? defaultConversations : undefined,
}: {
  account?: AccountGateway;
  diary?: DiaryGateway;
  onboarding?: OnboardingGateway;
  conversations?: ConversationGateway;
} = {}) {
  const page = useSyncExternalStore(subscribeToNavigation, currentPage);
  const session = useAccount(account);
  const tour = useOnboarding(session.user?.id ?? null, onboarding);
  const [profileDraft, setProfileDraft] = useState<{
    owner: string;
    profile: ProfileDraft;
  } | null>(null);
  const composer = useRef<{ fill(text: string): void }>(null);
  const [confirmationExpired] = useState(
    () =>
      new URLSearchParams(window.location.search).get("auth") === "confirm" &&
      new URLSearchParams(window.location.hash.slice(1)).get("error_code") ===
        "otp_expired",
  );
  useEffect(() => {
    if (
      !session.ready ||
      new URLSearchParams(window.location.search).get("auth") !== "confirm"
    )
      return;
    const destination = session.user ? "#profile" : "#account";
    window.history.replaceState(
      null,
      "",
      window.location.pathname + destination,
    );
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }, [session.ready, session.user]);
  const [signOutPending, setSignOutPending] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [importError, setImportError] = useState("");
  const [importPending, setImportPending] = useState(false);
  const [mealToLog, setMealToLog] = useState<{
    userId: string;
    meal: MenuItemRecord;
  } | null>(null);
  const showingNutrition = page === "#nutrition";
  const showingProfile = page === "#profile";
  const showingAccount =
    session.recovery ||
    page === "#account" ||
    page === "#signup" ||
    (!session.user && protectedPages.has(page));
  const guestProfile = loadProfile();

  const returnTo = useRef("#profile");
  const activeUserId = useRef(session.user?.id);
  useEffect(() => {
    activeUserId.current = session.user?.id;
  }, [session.user?.id]);
  const rememberDestination = useCallback((destination: string) => {
    if (!protectedPages.has(destination)) return;
    returnTo.current = destination;
    try {
      sessionStorage.setItem(returnDestinationKey, destination);
    } catch {
      // The in-memory destination still works when browser storage is unavailable.
    }
  }, []);
  function afterSignIn() {
    let destination = returnTo.current;
    try {
      const saved = sessionStorage.getItem(returnDestinationKey);
      if (saved && protectedPages.has(saved)) destination = saved;
      sessionStorage.removeItem(returnDestinationKey);
    } catch {
      destination = returnTo.current;
    }
    window.location.hash = destination;
  }
  useEffect(() => {
    if (session.ready && !session.user && protectedPages.has(page)) {
      if (signOutPending) window.location.hash = "#home";
      else {
        rememberDestination(page);
        window.location.hash = "#account";
      }
    }
  }, [page, session.ready, session.user, signOutPending, rememberDestination]);
  const userId = session.user?.id;
  const rememberDraft = useCallback(
    (profile: ProfileDraft) => {
      if (userId) setProfileDraft({ owner: userId, profile });
    },
    [userId],
  );
  const { invalidate } = session;
  const isCurrent = useCallback(
    () => !!userId && activeUserId.current === userId,
    [userId],
  );
  const onUnauthorized = useCallback(() => {
    rememberDestination(currentPage() === "#home" ? "#chat" : currentPage());
    invalidate();
    window.location.hash = "#account";
    // Clear provider credentials after closing private content.
    void account!.signOut().catch(() => {
      if (!activeUserId.current) invalidate();
    });
  }, [account, invalidate, rememberDestination]);
  const apiRequest = useCallback(
    (url: string, options?: RequestInit) =>
      createApiRequest({
        getAccessToken: () => account!.getAccessToken(),
        isCurrent,
        onUnauthorized,
      })(url, options),
    [account, isCurrent, onUnauthorized],
  );

  async function signOut() {
    if (signOutPending) return;
    setSignOutPending(true);
    setSignOutError("");
    try {
      await account?.signOut();
      window.location.hash = "#home";
    } catch {
      setSignOutError("Couldn’t sign out. Please try again.");
    } finally {
      setSignOutPending(false);
    }
  }

  async function importProfile() {
    if (importPending) return;
    setImportPending(true);
    setImportError("");
    try {
      await session.saveProfile(guestProfile);
    } catch {
      setImportError("Couldn’t import your profile. Please try again.");
    } finally {
      setImportPending(false);
    }
  }

  let content;
  if (!session.ready) {
    content = <p role="status">Restoring your account…</p>;
  } else if (showingAccount) {
    content = (
      <Account
        key={
          session.recovery
            ? "recovery"
            : page === "#signup"
              ? "signup"
              : "account"
        }
        account={account}
        recovery={session.recovery}
        confirmationExpired={confirmationExpired}
        initialMode={page === "#signup" ? "signup" : "signin"}
        onRecoveryFinished={session.finishRecovery}
        onSignedIn={afterSignIn}
      />
    );
  } else if (!session.user) {
    content = <Landing />;
  } else if (session.loading) {
    content = <p role="status">Loading your profile…</p>;
  } else if (session.user && session.error) {
    content = (
      <section>
        <p role="status">{session.error}</p>
        <button type="button" onClick={session.reloadProfile}>
          Reload profile
        </button>
      </section>
    );
  } else if (showingNutrition) {
    content = (
      <NutritionDiary
        userId={session.user?.id ?? null}
        gateway={diary}
        goals={session.record?.profile.nutritionGoals ?? null}
        onEditGoals={() => {
          window.location.hash = "#profile";
        }}
      />
    );
  } else if (showingProfile) {
    content = (
      <>
        {session.user && !session.record && guestProfile.name.trim() && (
          <div className="profile-import">
            <button
              type="button"
              disabled={importPending}
              onClick={importProfile}
            >
              Import browser profile
            </button>
            <p role="status">{importError}</p>
          </div>
        )}
        {importPending ? (
          <p role="status">Importing your profile…</p>
        ) : (
          <Profile
            key={`profile:${session.user?.id ?? "guest"}`}
            initialProfile={
              session.user
                ? tour.active && profileDraft?.owner === session.user.id
                  ? profileDraft.profile
                  : (session.record?.profile ?? emptyProfile)
                : undefined
            }
            onDraftChange={tour.active ? rememberDraft : undefined}
            onSave={session.user ? session.saveProfile : undefined}
            onReload={session.user ? session.reloadProfile : undefined}
          />
        )}
      </>
    );
  } else {
    content = (
      <MealRequest
        userId={session.user?.id ?? null}
        conversations={conversations}
        discovery
        composerRef={composer}
        key={`chat:${session.user?.id ?? "guest"}`}
        onLogMeal={
          session.user && diary
            ? (meal) => setMealToLog({ userId: session.user!.id, meal })
            : undefined
        }
        dietary={
          session.user
            ? (session.record?.profile.dietary ?? emptyProfile.dietary)
            : undefined
        }
      />
    );
  }

  return (
    <ApiRequestContext.Provider value={apiRequest}>
      <div
        data-public={!session.user || undefined}
        className={
          showingProfile || showingAccount || showingNutrition
            ? "profile-page"
            : "home-page"
        }
      >
        <header className="site-header">
          <div className="header-inner">
            <a className="wordmark" href="#home">
              Hoos Eating
            </a>
            <nav aria-label="Main navigation">
              {session.user && (
                <>
                  <a
                    className="profile-link"
                    href="#chat"
                    aria-current={
                      !showingNutrition && !showingProfile && !showingAccount
                        ? "page"
                        : undefined
                    }
                  >
                    Chat
                  </a>
                  <a
                    className="profile-link"
                    href="#nutrition"
                    aria-current={showingNutrition ? "page" : undefined}
                  >
                    Nutrition
                  </a>
                  <a
                    className="profile-link"
                    href="#profile"
                    aria-current={showingProfile ? "page" : undefined}
                  >
                    Profile
                  </a>
                </>
              )}
              {!session.user && (
                <>
                  <a
                    className="profile-link public-signin"
                    href="#account"
                    aria-current={
                      showingAccount && page !== "#signup" ? "page" : undefined
                    }
                  >
                    Sign in
                  </a>
                  <a
                    className="profile-link public-signup"
                    href="#signup"
                    aria-current={page === "#signup" ? "page" : undefined}
                  >
                    Sign up
                  </a>
                </>
              )}
            </nav>
          </div>
        </header>
        <main
          id={showingProfile ? "profile" : showingAccount ? "account" : "home"}
        >
          {!session.user && session.error && (
            <p role="status">{session.error}</p>
          )}
          {session.user && (
            <Onboarding
              page={page}
              tour={tour}
              onExample={(text) => composer.current?.fill(text)}
            />
          )}
          {content}
          {session.user && showingProfile && (
            <section className="profile-account" aria-label="Account">
              <button
                className="account-signout"
                type="button"
                disabled={signOutPending}
                onClick={signOut}
              >
                Sign out
              </button>
              {signOutError && <p role="status">{signOutError}</p>}
            </section>
          )}
          {mealToLog &&
            session.user?.id === mealToLog.userId &&
            diary &&
            !showingNutrition &&
            !showingProfile &&
            !showingAccount && (
              <LogMeal
                key={`meal-log:${mealToLog.userId}`}
                meal={mealToLog.meal}
                gateway={diary}
                onClose={() => setMealToLog(null)}
              />
            )}
        </main>
      </div>
    </ApiRequestContext.Provider>
  );
}
