// `/settings/candidate-info`, "Candidate information and support" (specs/m3b-candidate-experience.md B-11, B-25, B-31): what the
// candidate notice and the help panel say about the employer, and the extra time that needs no answer from anybody.
// Staff read it; owners and admins change it (the server decides). The addresses are the organisation's own business
// contacts, never a candidate's. `version` goes back as it was read, so one person's save never undoes another's.
import { OrgPoliciesUpdateReq, type OrgPoliciesRes } from '@trace/shared/contracts/m3b';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import type { ApiClient } from '../../api/client';
import { getOrgPolicies, putOrgPolicies } from '../../api/endpoints';
import { useApi, useOrgInfo } from '../../api/runtime';
import { errorText } from '../../common/messages';
import ui from '../../common/Ui.module.css';
import { useResource } from '../../common/useResource';
import { canEditOrgPolicies } from '../../shell/nav';

export const MISSING_CONTACT_TEXT =
  'No grievance contact is set. Until there is one, a new test cannot be published, and a candidate cannot read the notice and cannot give consent.';
const CHANGED_TEXT =
  'Somebody else changed these settings since you opened them. What you typed is still here.';

const SAVED_TEXT = 'Saved.';
const SAVED_BEFORE_TEXT = 'Saved. What you typed after that is not saved yet.';

type Key = Exclude<keyof OrgPoliciesRes, 'version'>;
type Fields = Record<Key, string>;
export type PolicyErrors = Partial<Record<Key, string>>;

const FIELDS: readonly {
  key: Key;
  label: string;
  type: 'text' | 'email' | 'tel';
  error: string;
  hint?: string;
}[] = [
  {
    key: 'extraTimeAutoMaxPct',
    label: 'Automatic extra time (percent, 0 to 25)',
    type: 'text',
    error: 'Use a whole number from 0 to 25.',
    hint: 'A candidate gets up to this much at once. More than this waits for an answer from your team.',
  },
  {
    key: 'fiduciaryName',
    label: 'Legal name of the organisation',
    type: 'text',
    error: 'Give the name on one line of plain text, up to 200 characters.',
    hint: 'The candidate notice names this organisation as the one that decides how their data is used.',
  },
  {
    key: 'grievanceContact',
    label: 'Grievance contact email',
    type: 'email',
    error: 'Give one email address, such as name@example.com.',
    hint: 'Candidates write here about their data. A business address, not a person’s own.',
  },
  {
    key: 'supportEmail',
    label: 'Support email (optional)',
    type: 'email',
    error: 'Give one email address, such as name@example.com.',
    hint: 'Shown in the candidate’s help panel.',
  },
  {
    key: 'supportWhatsapp',
    label: 'Support WhatsApp number (optional)',
    type: 'tel',
    error: 'Give the number with + and the country code, digits only, without spaces.',
    hint: 'Shown in the candidate’s help panel.',
  },
];

const fieldsOf = (p: OrgPoliciesRes): Fields => ({
  extraTimeAutoMaxPct: String(p.extraTimeAutoMaxPct),
  fiduciaryName: p.fiduciaryName,
  grievanceContact: p.grievanceContact ?? '',
  supportEmail: p.supportEmail ?? '',
  supportWhatsapp: p.supportWhatsapp ?? '',
});

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The request the typed values make, or the fields the contract refuses. */
export function toPolicyRequest(
  fields: Fields,
  version: number,
): { ok: true; request: OrgPoliciesUpdateReq } | { ok: false; errors: PolicyErrors } {
  const pct = fields.extraTimeAutoMaxPct.trim();
  const parsed = OrgPoliciesUpdateReq.safeParse({
    extraTimeAutoMaxPct: /^[0-9]{1,3}$/.test(pct) ? Number(pct) : Number.NaN,
    fiduciaryName: fields.fiduciaryName,
    grievanceContact: orNull(fields.grievanceContact),
    supportEmail: orNull(fields.supportEmail),
    supportWhatsapp: orNull(fields.supportWhatsapp),
    version,
  });
  if (parsed.success) return { ok: true, request: parsed.data };
  const errors: PolicyErrors = {};
  for (const issue of parsed.error.issues) {
    const field = FIELDS.find((f) => f.key === issue.path[0]);
    if (field !== undefined) errors[field.key] = field.error;
  }
  return { ok: false, errors };
}

/** What a recruiter sees: the values as text. */
export function PoliciesReadView({ policies }: { policies: OrgPoliciesRes }) {
  const fields = fieldsOf(policies);
  return (
    <div className={ui.stack}>
      <p className={ui.note}>Only an owner or admin can change these.</p>
      <dl className={ui.items}>
        {FIELDS.map((f) => (
          <div key={f.key}>
            <dt className={ui.label}>{f.label}</dt>
            <dd>{fields[f.key] === '' ? 'Not set' : fields[f.key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PoliciesFormView({
  fields,
  errors,
  busy,
  onField,
  onSave,
  inputRef,
}: {
  fields: Fields;
  errors: PolicyErrors;
  busy: boolean;
  onField(key: Key, value: string): void;
  onSave(): void;
  inputRef?(key: Key, element: HTMLInputElement | null): void;
}) {
  return (
    <form
      className={ui.form}
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!busy) onSave();
      }}
    >
      {FIELDS.map((f) => {
        const error = errors[f.key];
        const hintId = `policy-${f.key}-hint`;
        const errorId = `policy-${f.key}-error`;
        return (
          <div key={f.key} className={ui.field}>
            <label className={ui.field}>
              <span className={ui.label}>{f.label}</span>
              <input
                className={ui.input}
                type={f.type}
                inputMode={f.key === 'extraTimeAutoMaxPct' ? 'numeric' : undefined}
                autoComplete="off"
                value={fields[f.key]}
                ref={(element) => inputRef?.(f.key, element)}
                aria-invalid={error === undefined ? undefined : true}
                aria-describedby={error === undefined ? hintId : `${hintId} ${errorId}`}
                onChange={(e) => {
                  onField(f.key, e.target.value);
                }}
              />
            </label>
            <span id={hintId} className={ui.note}>
              {f.hint}
            </span>
            {error !== undefined && (
              <span id={errorId} role="alert" className={ui.alert}>
                {error}
              </span>
            )}
          </div>
        );
      })}
      <div className={ui.row}>
        <button type="submit" className={`${ui.button} ${ui.primary}`} disabled={busy}>
          Save settings
        </button>
      </div>
    </form>
  );
}

function PoliciesEditor({ api, initial }: { api: ApiClient; initial: OrgPoliciesRes }) {
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState(() => fieldsOf(initial));
  const [errors, setErrors] = useState<PolicyErrors>({});
  const [busy, setBusy] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const inputs = useRef(new Map<Key, HTMLInputElement>());

  /** Takes the server's values, but for a field that was typed in since the request left with `sent`. */
  const adopt = (next: OrgPoliciesRes, sent: Fields) => {
    const stored = fieldsOf(next);
    setSaved(next);
    setFields((current) => {
      const merged = { ...stored };
      for (const { key } of FIELDS) {
        if (current[key] !== sent[key]) merged[key] = current[key];
      }
      return merged;
    });
    setErrors({});
  };

  const save = async () => {
    setSavedNote(false);
    setFailure(null);
    const built = toPolicyRequest(fields, saved.version);
    if (!built.ok) {
      setErrors(built.errors);
      const first = FIELDS.find((f) => built.errors[f.key] !== undefined);
      if (first !== undefined) inputs.current.get(first.key)?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    const result = await putOrgPolicies(api, built.request);
    setBusy(false);
    if (result.ok) {
      adopt(result.data, fields);
      setSavedNote(true);
    } else {
      setFailure(result.code);
    }
  };

  const reload = async () => {
    setBusy(true);
    const result = await getOrgPolicies(api);
    setBusy(false);
    if (result.ok) {
      adopt(result.data, fields);
      setFailure(null);
    } else {
      setFailure(result.code);
    }
  };

  // The note goes at the next key press, so words that differ from the saved ones were typed while the save ran.
  const stored = fieldsOf(saved);
  const unsaved = FIELDS.some(({ key }) => fields[key] !== stored[key]);

  return (
    <div className={ui.stack}>
      {saved.grievanceContact === null && <p className={ui.banner}>{MISSING_CONTACT_TEXT}</p>}
      <PoliciesFormView
        fields={fields}
        errors={errors}
        busy={busy}
        onField={(key, value) => {
          setFields((current) => ({ ...current, [key]: value }));
          setSavedNote(false);
        }}
        onSave={() => void save()}
        inputRef={(key, element) => {
          if (element === null) inputs.current.delete(key);
          else inputs.current.set(key, element);
        }}
      />
      {savedNote && <p role="status">{unsaved ? SAVED_BEFORE_TEXT : SAVED_TEXT}</p>}
      {failure !== null && (
        <p role="alert" className={ui.alert}>
          {failure === 'conflict' ? CHANGED_TEXT : errorText(failure)}
        </p>
      )}
      {failure === 'conflict' && (
        <div className={ui.row}>
          <button type="button" className={ui.button} disabled={busy} onClick={() => void reload()}>
            Reload the current settings
          </button>
        </div>
      )}
    </div>
  );
}

export function NoticeSettingsRoute() {
  const api = useApi();
  const info = useOrgInfo();
  const load = useCallback(() => getOrgPolicies(api as ApiClient), [api]);
  const [state] = useResource(api === null ? null : load);
  const edits = info !== null && canEditOrgPolicies(info.roles);
  return (
    <section className={ui.stack}>
      <h2 className={ui.title}>Candidate information and support</h2>
      {state.kind === 'loading' && <p role="status">Loading...</p>}
      {state.kind === 'error' && (
        <p role="alert" className={ui.alert}>
          {errorText(state.code)}
        </p>
      )}
      {state.kind === 'ready' && api !== null && edits && (
        <PoliciesEditor api={api} initial={state.data} />
      )}
      {state.kind === 'ready' && !edits && (
        <>
          {state.data.grievanceContact === null && (
            <p className={ui.banner}>{MISSING_CONTACT_TEXT}</p>
          )}
          <PoliciesReadView policies={state.data} />
        </>
      )}
    </section>
  );
}
