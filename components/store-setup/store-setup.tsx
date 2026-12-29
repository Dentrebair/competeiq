"use client";

import { useState, useTransition, type FormEvent } from "react";

import { readStoreDraft, saveBrandProfile, saveBusinessContext } from "@/app/actions/onboarding";
import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { BrandRules } from "@/components/store-setup/brand-rules";
import { BusinessProfileForm, StageChoice } from "@/components/store-setup/business-profile";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { EMPTY_MERCHANT_PROFILE, isSelling, type BusinessStage } from "@/lib/merchant-profile";
import { MAX_DESCRIPTION_CHARS } from "@/lib/store-input";
import { MAX_BRAND_CONTEXT_CHARS } from "@/lib/brand-profile-draft";
import type { BrandProfile, BrandRule, CompetitorSuggestion } from "@/lib/types/database";

export function StoreSetup({
  profile,
  initialSuggestions,
  initialRules = [],
  openSlots,
}: {
  profile: BrandProfile | null;
  initialSuggestions?: CompetitorSuggestion[];
  initialRules?: BrandRule[];
  /** Free-tier competitor slots still open. The picker cannot select more than this. */
  openSlots: number;
}) {
  const [stage, setStage] = useState<BusinessStage | null>(profile?.stage ?? null);
  const [url, setUrl] = useState(profile?.url ?? "");
  const [description, setDescription] = useState("");
  const [priorities, setPriorities] = useState(profile?.priorities ?? "");
  const [notes, setNotes] = useState(profile?.notes ?? "");
  const [marginLimits, setMarginLimits] = useState(profile?.margin_limits ?? "");
  const [stockConstraints, setStockConstraints] = useState(profile?.stock_constraints ?? "");
  const [targetCustomer, setTargetCustomer] = useState(profile?.target_customer ?? "");
  const [verified, setVerified] = useState(Boolean(profile?.url));
  // A search saves what it learns against the stage already stored, so before launch the
  // two have to agree: a description cannot replace the address of a store still down as live.
  const [savedStage, setSavedStage] = useState<BusinessStage | null>(profile?.stage ?? null);
  const [error, setError] = useState<string | null>(null);
  const [contextStatus, setContextStatus] = useState<string | null>(null);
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
        result.ok ? "Business context saved. AI recommendations will use it." : result.error ?? "Could not save business context.",
      );
    });
  };

  return (
    <main className="min-h-screen bg-gradient-to-br from-surface to-surface-sunken pb-20">
      <div className="mx-auto max-w-2xl px-6 pt-12">
        {/* Header */}
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-tight text-ink">Tell us about your business</h1>
          <p className="mt-3 text-lg text-ink-muted">
            We&apos;ll find competitors to monitor and help you stay ahead.
          </p>
        </div>

        <StageChoice value={stage} onChange={setStage} />

        {selling ? (
          <section className="mb-6 rounded-2xl border border-border bg-surface p-6 shadow-sm">
            <h2 className="text-xl font-bold tracking-tight text-ink">Your store</h2>
            <label htmlFor="url" className="mt-4 block text-sm font-semibold text-ink">
              Your store URL
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="url"
                type="url"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setVerified(false);
                }}
                placeholder="yourstore.com"
                disabled={verified}
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:bg-surface-sunken disabled:opacity-50"
              />
              {verified ? (
                <div className="flex items-center justify-center rounded-lg bg-sev-low-wash px-4" role="status">
                  <span aria-hidden className="text-2xl text-sev-low">✓</span>
                  <span className="sr-only">Store verified</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={verifyUrl}
                  disabled={reading || !url.trim()}
                  className="whitespace-nowrap rounded-lg bg-accent px-4 py-3 text-base font-semibold text-accent-contrast transition-all hover:bg-accent-hover disabled:opacity-60"
                >
                  {reading ? "Verifying…" : "Verify store"}
                </button>
              )}
            </div>
            {error ? <ErrorNote>{error}</ErrorNote> : null}
          </section>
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

        <BrandRules initial={initialRules} />

        <form
          onSubmit={saveContext}
          className="mb-6 rounded-2xl border border-border bg-surface p-6 shadow-sm"
        >
          <h2 className="text-xl font-bold tracking-tight text-ink">Anything else we should know? (optional)</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            Keep your store as context, not as a monitored competitor. These details help tailor
            competitor discovery, alert explanations, briefings, and deeper analysis. You can leave
            any field blank.
          </p>

          <label htmlFor="business-priorities" className="mt-5 block text-sm font-semibold text-ink">
            Business goals and priorities
          </label>
          <textarea
            id="business-priorities"
            name="priorities"
            value={priorities}
            onChange={(event) => setPriorities(event.target.value)}
            maxLength={MAX_BRAND_CONTEXT_CHARS}
            rows={3}
            placeholder="For example: protect premium positioning, grow repeat purchases, or avoid discounting below a target margin."
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />

          <label htmlFor="business-notes" className="mt-4 block text-sm font-semibold text-ink">
            Other details the AI should know
          </label>
          <textarea
            id="business-notes"
            name="notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={MAX_BRAND_CONTEXT_CHARS}
            rows={4}
            placeholder="Key products, customer segments, sales channels, markets, promotion approach, cost constraints, or anything else that changes what advice makes sense."
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
          <label htmlFor="business-margin" className="mt-4 block text-sm font-semibold text-ink">
            Margin floor or discount limit
          </label>
          <input
            id="business-margin"
            name="margin_limits"
            value={marginLimits}
            onChange={(event) => setMarginLimits(event.target.value)}
            maxLength={MAX_BRAND_CONTEXT_CHARS}
            placeholder="For example: never below 35% gross margin, discounts capped at 15%"
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />

          <label htmlFor="business-stock" className="mt-4 block text-sm font-semibold text-ink">
            Stock constraints
          </label>
          <input
            id="business-stock"
            name="stock_constraints"
            value={stockConstraints}
            onChange={(event) => setStockConstraints(event.target.value)}
            maxLength={MAX_BRAND_CONTEXT_CHARS}
            placeholder="For example: bestsellers sell out in a week, roasting capacity is fixed"
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />

          <label htmlFor="business-customer" className="mt-4 block text-sm font-semibold text-ink">
            Target customer
          </label>
          <input
            id="business-customer"
            name="target_customer"
            value={targetCustomer}
            onChange={(event) => setTargetCustomer(event.target.value)}
            maxLength={MAX_BRAND_CONTEXT_CHARS}
            placeholder="For example: home brewers who buy whole bean on subscription"
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />

          <p className="mt-2 text-xs text-ink-faint">
            Add only what is useful for business recommendations. Up to {MAX_BRAND_CONTEXT_CHARS} characters per field.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={savingContext}
              className="rounded-lg bg-solid px-4 py-2.5 text-base font-semibold text-solid-ink transition-colors hover:bg-solid-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingContext ? "Saving…" : "Save business context"}
            </button>
            {contextStatus ? (
              <p role={contextStatus.startsWith("Business context saved") ? "status" : "alert"} className="text-sm text-ink-muted">
                {contextStatus}
              </p>
            ) : null}
          </div>
        </form>

        {stage ? (
          <section className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
            <h2 className="text-xl font-bold tracking-tight text-ink">Find your competitors</h2>
            {selling ? (
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                {verified
                  ? "We search the web for stores that sell similar products to similar customers."
                  : "Verify your store address above first."}
              </p>
            ) : (
              <>
                <label htmlFor="description" className="mt-4 block text-sm font-semibold text-ink">
                  Describe your idea (optional)
                </label>
                <p className="mt-1 text-sm text-ink-faint">
                  More detail finds closer matches: what you&apos;ll sell, to whom, and what sets it apart
                </p>
                <textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  maxLength={MAX_DESCRIPTION_CHARS}
                  placeholder="E.g., Premium outdoor gear for hikers and campers, 25-55 years old, eco-conscious buyers willing to pay for quality."
                  className="mt-3 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
                {!canDiscover ? (
                  <p className="mt-2 text-sm text-ink-muted">
                    {savedStage ? "Save your answers above to start." : "Save your answers above, or describe your idea, to start."}
                  </p>
                ) : null}
              </>
            )}

            <button
              type="button"
              onClick={discover}
              disabled={running || !canDiscover}
              className="mt-4 w-full rounded-lg bg-accent px-4 py-3 text-base font-semibold text-accent-contrast transition-all hover:bg-accent-hover disabled:opacity-60"
            >
              {running ? "Finding competitors…" : "Find competitors"}
            </button>

            {state.error ? <ErrorNote>{state.error}</ErrorNote> : null}
          </section>
        ) : null}

        {running ? <DiscoveryProgress state={state} onStop={stop} className="mt-8" /> : null}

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
      </div>
    </main>
  );
}

function ErrorNote({ children }: { children: string }) {
  return (
    <div role="alert" className="mt-4 rounded-lg border border-sev-critical bg-sev-critical-wash px-4 py-3">
      <p className="text-sm font-medium text-sev-critical">{children}</p>
    </div>
  );
}
