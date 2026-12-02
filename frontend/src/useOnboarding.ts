import { useEffect, useRef, useState } from "react";
import type {
  OnboardingGateway,
  TourRecord,
  TourUpdate,
} from "./onboardingGateway";

type Context = {
  owner: string;
  record: TourRecord | null;
  saving: boolean;
  queued: TourUpdate | null;
  retry: TourUpdate | null;
};
type State = {
  owner: string | null;
  record: TourRecord | null;
  error: string;
  busy: boolean;
};
export function useOnboarding(
  owner: string | null,
  gateway: OnboardingGateway | undefined,
) {
  const [state, setState] = useState<State>({
    owner: null,
    record: null,
    error: "",
    busy: false,
  });
  const [hidden, setHidden] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const context = useRef<Context | null>(null);
  useEffect(() => {
    const request: Context | null =
      owner && gateway
        ? { owner, record: null, saving: false, queued: null, retry: null }
        : null;
    context.current = request;
    if (!request || !gateway) return;
    let active = true;
    gateway
      .load()
      .then((record) => {
        if (active) {
          request.record = record;
          setState({ owner, record, error: "", busy: false });
        }
      })
      .catch(() => {
        if (active)
          setState({
            owner,
            record: null,
            error: "Couldn’t load your tutorial.",
            busy: false,
          });
      });
    return () => {
      active = false;
    };
  }, [owner, gateway, reload]);
  async function save(update: TourUpdate) {
    const request = context.current;
    if (!owner || !gateway || !request?.record || request.owner !== owner)
      return;
    if (request.saving) {
      request.queued = update;
      return;
    }
    request.saving = true;
    setState({ owner, record: request.record, error: "", busy: true });
    try {
      const record = await gateway.save(update, {
        expectedVersion: request.record.version,
      });
      if (context.current !== request) return;
      request.record = record;
      request.retry = null;
      setState({ owner, record, error: "", busy: false });
    } catch (error) {
      if (context.current !== request) return;
      if ((error as { code?: string }).code === "ONBOARDING_CONFLICT") {
        try {
          const record = await gateway.load();
          if (context.current === request) {
            request.record = record;
            setState({ owner, record, error: "", busy: false });
          }
        } catch {
          if (context.current === request)
            setState((previous) => ({
              ...previous,
              error: "Couldn’t load your tutorial.",
              busy: false,
            }));
        }
      } else {
        request.retry = update;
        setState((previous) => ({
          ...previous,
          error: "Couldn’t save your tutorial.",
          busy: false,
        }));
      }
    } finally {
      request.saving = false;
      const next = request.queued;
      request.queued = null;
      if (next && context.current === request) void save(next);
    }
  }
  const record = state.owner === owner ? state.record : null;
  return {
    record,
    active:
      !!record &&
      hidden !== owner &&
      ["pending", "in_progress"].includes(record.status),
    busy: state.owner === owner && state.busy,
    error: state.owner === owner ? state.error : "",
    save,
    dismiss() {
      if (!record) return;
      setHidden(owner);
      void save({ status: "skipped", step: record.step });
    },
    retry() {
      const update = context.current?.retry;
      if (update) void save(update);
      else setReload((value) => value + 1);
    },
  };
}
