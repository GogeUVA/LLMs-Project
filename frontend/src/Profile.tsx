import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import DietaryFields, { type DietaryDraft } from "./DietaryFields";
import NutritionGoalEditor from "./NutritionGoalEditor";
import { goalError, type NutritionGoals } from "./nutritionGoals";

import { loadProfile, storageKey, type ProfileDraft } from "./profileStorage";

type Details = Omit<ReturnType<typeof loadProfile>, "dietary">;

const fields = [
  {
    key: "name",
    label: "Name",
    type: "text",
    autoComplete: "name",
    maxLength: 100,
    required: true,
  },
  { key: "age", label: "Age", type: "number", min: 1, step: 1 },
  {
    key: "height",
    label: "Height (inches)",
    type: "number",
    min: 0.1,
    step: "any",
  },
  {
    key: "weight",
    label: "Weight (lbs)",
    type: "number",
    min: 0.1,
    step: "any",
  },
] as const;

export default function Profile({
  initialProfile,
  onSave,
  onReload,
  onDraftChange,
}: {
  onDraftChange?: (profile: ProfileDraft) => void;
  initialProfile?: ProfileDraft;
  onSave?: (profile: ProfileDraft) => Promise<void>;
  onReload?: () => void;
}) {
  const [profile, setProfile] = useState(() => initialProfile ?? loadProfile());
  useEffect(() => {
    onDraftChange?.(profile);
  }, [profile, onDraftChange]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [surveyChanged, setSurveyChanged] = useState(false);
  const [goalPending, setGoalPending] = useState(false);
  const submitting = useRef(false);

  function updateProfile(change: Partial<Details> | { dietary: DietaryDraft }) {
    if ("age" in change || "height" in change || "weight" in change)
      setSurveyChanged(true);
    setProfile((current) => ({ ...current, ...change }));
    setMessage("");
  }

  const updateGoals = useCallback((plan: NutritionGoals) => {
    setProfile((current) => ({ ...current, nutritionGoals: plan }));
    setMessage("");
  }, []);
  const acceptCalculatedGoals = useCallback((plan: NutritionGoals) => {
    setProfile((current) => ({ ...current, nutritionGoals: plan }));
    setSurveyChanged(false);
    setMessage("");
  }, []);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || goalPending) return;
    const name = profile.name.trim();
    if (!name) {
      setMessage("Enter your name to save your profile.");
      return;
    }
    const saved = { ...profile, name };
    if (saved.age && Number(saved.age) < 18) delete saved.nutritionGoals;
    const goals = saved.nutritionGoals;
    if (goals) {
      const error = goalError(goals);
      if (error) {
        setMessage(error);
        return;
      }
      const survey = goals.survey;
      if (
        (surveyChanged && goals.mode === "estimate") ||
        (survey &&
          (survey.age !== Number(profile.age) ||
            survey.height_inches !== Number(profile.height) ||
            survey.weight_lbs !== Number(profile.weight)))
      ) {
        setMessage("Wait for your targets to update before saving.");
        return;
      }
    }
    submitting.current = true;
    setPending(true);
    setMessage("");
    try {
      if (onSave) await onSave(saved);
      else
        localStorage.setItem(
          storageKey,
          JSON.stringify({ ...saved, units: "imperial" }),
        );
      setProfile(saved);
      setMessage("Profile saved.");
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "PROFILE_CONFLICT"
      ) {
        setConflict(true);
        setMessage(
          "Your profile changed on another device. Reload it before saving.",
        );
      } else
        setMessage(
          onSave
            ? "Couldn’t save your profile. Your edits are still here."
            : "Couldn’t save your profile in this browser. Your edits are still here.",
        );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <div className="page-intro">
        <h1>Your profile</h1>
      </div>
      <form className="profile-form" onSubmit={saveProfile}>
        <fieldset className="profile-details">
          <legend>Personal details</legend>
          <div className="profile-grid">
            {fields.map(({ key, label, ...attributes }) => (
              <label key={key}>
                {label}
                <input
                  {...attributes}
                  value={profile[key]}
                  onChange={(event) =>
                    updateProfile({ [key]: event.target.value })
                  }
                />
              </label>
            ))}
          </div>
        </fieldset>
        <NutritionGoalEditor
          value={profile.nutritionGoals}
          details={profile}
          onChange={updateGoals}
          onCalculated={acceptCalculatedGoals}
          onPendingChange={setGoalPending}
          needsRecalculation={surveyChanged}
          onSurveyChange={() => {
            setSurveyChanged(true);
            setMessage("");
          }}
        />
        <section aria-labelledby="dietary-heading">
          <h2 id="dietary-heading">Dietary needs</h2>
          <DietaryFields
            value={profile.dietary}
            onChange={(dietary) => updateProfile({ dietary })}
          />
        </section>
        <div className="profile-actions">
          <button type="submit" disabled={pending || conflict || goalPending}>
            Save profile
          </button>
          {conflict && onReload && (
            <button type="button" onClick={onReload}>
              Reload profile
            </button>
          )}
          <p role="status">{message}</p>
        </div>
      </form>
    </>
  );
}
