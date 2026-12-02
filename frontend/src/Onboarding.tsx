import { useEffect, useRef } from "react";
import DiningArtwork from "./DiningArtwork";
import type { TourStep } from "./onboardingGateway";
import type { useOnboarding } from "./useOnboarding";

const steps: TourStep[] = ["welcome", "profile", "nutrition", "chat"];
const titles = {
  profile: "Your profile",
  nutrition: "Your nutrition diary",
  chat: "Try meal chat",
};
const descriptions = {
  profile:
    "Add your details and dietary needs. Save changes, or continue without filling anything in.",
  nutrition: "Search for a food, log a serving, and see your daily progress.",
  chat: "Describe a meal and include anything that matters to you.",
};
function StepTrack({ step }: { step: TourStep }) {
  return (
    <ol className="tour-track" aria-label="Tutorial steps">
      {steps.map((item, index) => (
        <li
          key={item}
          aria-current={step === item ? "step" : undefined}
          data-complete={index < steps.indexOf(step) || undefined}
        >
          <span className="tour-track-mark" aria-hidden="true">
            {index < steps.indexOf(step) ? "✓" : index + 1}
          </span>
          <span>
            {item === "welcome"
              ? "Welcome"
              : item === "profile"
                ? "Profile"
                : item === "nutrition"
                  ? "Nutrition"
                  : "Chat"}
          </span>
        </li>
      ))}
    </ol>
  );
}
function CloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="m6 6 12 12M6 18 18 6" />
    </svg>
  );
}
function Welcome({
  begin,
  dismiss,
  busy,
}: {
  begin: () => void;
  dismiss: () => void;
  busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement as HTMLElement | null;
    if (node.showModal) {
      node.close();
      node.showModal();
    }
    node.querySelector<HTMLButtonElement>(".tour-primary")?.focus();
    return () => {
      if (node.close) node.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      open
      className="tour-welcome"
      aria-labelledby="tour-welcome-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <button
        className="tour-close"
        type="button"
        aria-label="Close tutorial"
        onClick={dismiss}
      >
        <CloseIcon />
      </button>
      <div className="tour-welcome-visual">
        <span className="entry-eyebrow">Made for your day.</span>
        <DiningArtwork />
        <p>
          Good food.
          <br />
          <em>Your way.</em>
        </p>
      </div>
      <div className="tour-welcome-content">
        <p className="tour-progress">1 of 4</p>
        <h2 id="tour-welcome-title">Welcome to Hoos Eating</h2>
        <p>
          A quick look around. Make this space yours, then find your next meal.
        </p>
        <StepTrack step="welcome" />
        <div className="tour-actions">
          <button
            className="tour-primary"
            type="button"
            disabled={busy}
            onClick={begin}
          >
            Begin
          </button>
          <button type="button" onClick={dismiss}>
            Skip tutorial
          </button>
        </div>
      </div>
    </dialog>
  );
}
export default function Onboarding({
  tour,
  onExample,
  page,
}: {
  page: string;
  tour: ReturnType<typeof useOnboarding>;
  onExample: (text: string) => void;
}) {
  const guide = useRef<HTMLElement>(null);
  const step = tour.active ? tour.record?.step : undefined;
  useEffect(() => {
    if (!step || step === "welcome") return;
    window.location.hash = `#${step}`;
  }, [step]);
  useEffect(() => {
    if (!step || step === "welcome" || page !== `#${step}`) return;
    guide.current?.focus({ preventScroll: true });
    const anchor = document.querySelector(
      step === "profile"
        ? ".profile-form"
        : step === "nutrition"
          ? ".nutrition-diary"
          : ".meal-request",
    );
    anchor?.classList.add("tour-highlight");
    return () => {
      anchor?.classList.remove("tour-highlight");
    };
  }, [step, page]);
  function dismiss() {
    tour.dismiss();
    if (["#account", "#signup", "#home"].includes(window.location.hash))
      window.location.hash = "#chat";
  }
  function move(next: TourStep) {
    void tour.save({ status: "in_progress", step: next });
  }
  return (
    <>
      {tour.error && (
        <div className="tour-feedback" role="status">
          <p>{tour.error}</p>
          <button type="button" disabled={tour.busy} onClick={tour.retry}>
            {tour.error.includes("save")
              ? "Retry saving tutorial"
              : "Retry tutorial"}
          </button>
        </div>
      )}
      {step === "welcome" && (
        <Welcome
          begin={() => move("profile")}
          dismiss={dismiss}
          busy={tour.busy}
        />
      )}
      {step && step !== "welcome" && (
        <aside
          ref={guide}
          className="onboarding-coach"
          role="region"
          aria-label="Getting started"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape") dismiss();
          }}
        >
          <button
            className="tour-close"
            type="button"
            aria-label="Close tutorial"
            onClick={dismiss}
          >
            <CloseIcon />
          </button>
          <div className="tour-coach-top">
            <StepTrack step={step} />
            <p className="tour-progress">{steps.indexOf(step) + 1} of 4</p>
          </div>
          <div className="tour-coach-body">
            <div className="tour-coach-copy">
              <h2>{titles[step]}</h2>
              <p>{descriptions[step]}</p>
              {step === "chat" && (
                <button
                  className="tour-example"
                  type="button"
                  onClick={() => onExample("Find a vegetarian meal on Grounds")}
                >
                  Find a vegetarian meal on Grounds
                </button>
              )}
            </div>
            <div className="tour-actions">
              <button
                type="button"
                disabled={tour.busy}
                onClick={() => {
                  const previous = steps[steps.indexOf(step) - 1];
                  void tour.save({
                    status: previous === "welcome" ? "pending" : "in_progress",
                    step: previous,
                  });
                }}
              >
                Back
              </button>
              {step === "chat" ? (
                <button
                  className="tour-primary"
                  type="button"
                  disabled={tour.busy}
                  onClick={() => {
                    void tour
                      .save({ status: "completed", step: "chat" })
                      .then(() =>
                        document
                          .querySelector<HTMLTextAreaElement>(
                            "#meal-description",
                          )
                          ?.focus(),
                      );
                  }}
                >
                  Finish
                </button>
              ) : (
                <button
                  className="tour-primary"
                  type="button"
                  disabled={tour.busy}
                  onClick={() => move(steps[steps.indexOf(step) + 1])}
                >
                  Next
                </button>
              )}
              <button type="button" onClick={dismiss}>
                Skip tutorial
              </button>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
