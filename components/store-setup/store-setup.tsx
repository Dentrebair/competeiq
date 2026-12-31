"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";

import { readStoreDraft, saveBrandProfile, saveBusinessContext } from "@/app/actions/onboarding";
import { PageBody } from "@/components/page-header";
import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { BrandRules } from "@/components/store-setup/brand-rules";
import { BusinessProfileForm, StageChoice } from "@/components/store-setup/business-profile";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { SetupSection } from "@/components/store-setup/section";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { ErrorText } from "@/components/ui/notice";
import { EMPTY_MERCHANT_PROFILE, isSelling, type BusinessStage } from "@/lib/merchant-profile";
import { MAX_DESCRIPTION_CHARS } from "@/lib/store-input";
import { MAX_BRAND_CONTEXT_CHARS } from "@/lib/brand-profile-draft";
import type { BrandProfile, BrandRule, CompetitorSuggestion } from "@/lib/types/database";

/** Free text the AI is told as it is. The names are columns on the brand's profile. */
const CONTEXT_FIELDS = [
  {
    name: "priorities",
    label: "Business goals and priorities",
    rows: 3,
    placeholder: "For example: protect premium positioning, grow repeat purchases, or avoid discounting below a target margin.",
  },
  {
    name: "notes",
    label: "Other details the AI should know",
    rows: 4,
    placeholder: "Customer segments, markets, promotion approach, or anything else that changes what advice makes sense.",
  },
  { name: "margin_limits", label: "Margin floor or discount limit", rows: 0, placeholder: "For example: never below 35% gross margin, discounts capped at 15%" },
  { name: "stock_constraints", label: "Stock constraints", rows: 0, placeholder: "For example: bestsellers sell out in a week, roasting capacity is fixed" },
  { name: "target_customer", label: "Target customer", rows: 0, placeholder: "For example: home brewers who buy whole bean on subscription" },
] as const;

export function StoreSetup({
  profile,
  initialSuggestions,
  initialRules = [],
  openSlots,
  delivery,
}: {
  profile: BrandProfile | null;
  initialSuggestions?: CompetitorSuggestion[];
  initialRules?: BrandRule[];
  /** Competitor slots still open. The picker cannot select more than this. */
  openSlots: number;
  /** The panel for where alerts are sent, which needs nothing from this form. */
  delivery?: ReactNode;
}) {
  const [stage, setStage] = useState<BusinessStage | null>(profile?.stage ?? null);
  const [url, setUrl] = useState(profile?.url ?? "");
  const [description, setDescription] = useState("");
  const [verified, setVerified] = useState(Boolean(profile?.url));
  // A search saves what it learns against the stage already stored, so before launch the
  // two have to agree: a description cannot replace the address of a store still down as live.
  const [savedStage, setSavedStage] = useState<BusinessStage | null>(profile?.stage ?? null);
  const [error, setError] = useState<string | null>(null);
  const [contextStatus, setContextStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const { state, start, stop, remove } = useDiscovery(initialSuggestions ?? []);
  const [reading, startReading] = useTransition();
  const [, startSaving] = useTransition();
  const [savingContext, startSavingContext] = useTransition();
  const running = state.status === "running";
  const selling = isSelling(stage);
  const canDiscover = selling ? verified : savedStage ? savedStage === stage : Boolean(description.trim());

  const runDiscovery = () => start({ mode: "profile" });
  const discover = () => (!selling && description.trim() ? start({ mode: "input", input: description }) : runDiscovery());

  const verifyUrl = () =>
    startReading(async () => {
      setError(null);
      const result = await readStoreDraft(url);
      if (result.ok) {
        startSaving(async () => {
          const saveResult = await saveBrandProfile(result.draft);
          if (saveResult.ok) {
            setVerified(true);
            setError(null);
          } else {
            setError(saveResult.error ?? "Could not save.");
          }
        });
      } else {
        setError(result.error);
      }
    });

  const saveContext = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setContextStatus(null);
    const formData = new FormData(event.currentTarget);
    startSavingContext(async () => {
      const result = await saveBusinessContext(formData);
      setContextStatus(
        result.ok
          ? { ok: true, text: "Saved. New advice will use it." }
          : { ok: false, text: result.error ?? "Your answers couldn't be saved. Try again." },
      );
    });
  };

  return (
    <PageBody>
      <StageChoice value={stage} onChange={setStage} />

      {selling ? (
        <SetupSection icon="competitors" hue="green" title="Your store" answer={verified ? url.replace(/^https?:\/\//, "").replace(/\/$/, "") : null}>
          <Field id="url" label="Your store URL" hint={verified ? undefined : "We read its public pages. AI notes what you sell and to whom, only to find closer rivals."}>
            <div className="flex flex-wrap gap-2">
              <Input
                id="url"
                type="url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setVerified(false);
                }}
                placeholder="yourstore.com"
                disabled={verified}
                className="flex-1 basis-56"
              />
              {verified ? (
                <>
                  <span role="status" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-green-wash px-4 text-base font-medium text-green-ink">
                    <span aria-hidden>✓</span> Verified
                  </span>
                  <Button variant="soft" tone="blue" onClick={() => setVerified(false)}>
                    Change
                  </Button>
                </>
              ) : (
                <Button onClick={verifyUrl} disabled={reading || !url.trim()}>
                  {reading ? "Verifying…" : "Verify store"}
                </Button>
              )}
            </div>
          </Field>
          <ErrorText className="mt-3">{error}</ErrorText>
        </SetupSection>
      ) : null}

      {stage ? (
        <BusinessProfileForm
          stage={stage}
          profile={profile ?? EMPTY_MERCHANT_PROFILE}
          currency={profile?.currency ?? null}
          storeVerified={verified}
          onSaved={() => setSavedStage(stage)}
        />
      ) : null}

      {stage || state.suggestions.length ? (
        <SetupSection icon="target" hue="blue" title="Find competitors" answer={openSlots === 0 ? "None left to add" : null}>
          {selling ? (
            <p className="text-base text-ink-muted">
              {verified ? "We search the web for stores like yours. It takes one to three minutes." : "Verify your store address above first."}
            </p>
          ) : (
            <>
              <Field
                id="description"
                label="Describe your idea (optional)"
                hint="More detail finds closer matches: what you'll sell, to whom, and what sets it apart."
              >
                <Textarea
                  id="description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={4}
                  maxLength={MAX_DESCRIPTION_CHARS}
                  placeholder="For example: premium outdoor gear for hikers aged 25 to 55 who will pay more for quality."
                />
              </Field>
              {!canDiscover ? (
                <p className="mt-2 text-sm text-ink-muted">
                  {savedStage ? "Save your answers above to start." : "Save your answers above, or describe your idea, to start."}
                </p>
              ) : null}
            </>
          )}
          <Button tone="purple" icon="sparkles" onClick={discover} disabled={running || !canDiscover} className="mt-4">
            {running ? "Finding competitors…" : "Find competitors"}
          </Button>
          <ErrorText className="mt-3">{state.error}</ErrorText>
          {running ? <DiscoveryProgress state={state} onStop={stop} className="mt-4" /> : null}
          <CompetitorPicker
            suggestions={state.suggestions}
            rejected={state.rejected}
            belowThreshold={state.belowThreshold}
            strongMatches={state.strongMatches}
            hasSearched={state.hasSearched && !running}
            openSlots={openSlots}
            onSearchAgain={running ? undefined : runDiscovery}
            onResolved={(ids) => remove(ids)}
          />
        </SetupSection>
      ) : null}

      {delivery}

      <BrandRules initial={initialRules} />

      <Fold card icon="pencil" hue="teal" title="More about your business" hint="Optional">
        <p className="text-base text-ink-muted">Anything here is told to the AI as you write it. Leave out what you like.</p>
        <form onSubmit={saveContext}>
          {CONTEXT_FIELDS.map(({ name, label, placeholder, rows }) => {
            const id = `business-${name}`;
            const shared = { id, name, defaultValue: profile?.[name] ?? "", maxLength: MAX_BRAND_CONTEXT_CHARS, placeholder };
            return (
              <Field key={name} id={id} label={label} className="mt-4">
                {rows ? <Textarea {...shared} rows={rows} /> : <Input {...shared} className="w-full" />}
              </Field>
            );
          })}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={savingContext}>
              {savingContext ? "Saving…" : "Save"}
            </Button>
            {contextStatus?.ok ? (
              <p role="status" className="text-base text-ink-muted">
                {contextStatus.text}
              </p>
            ) : (
              <ErrorText>{contextStatus?.text}</ErrorText>
            )}
          </div>
        </form>
      </Fold>
    </PageBody>
  );
}
