"use client";

import { useState, useTransition } from "react";

import { addCompetitor, type CompetitorActionState } from "@/app/actions/competitors";
import { ProductScopeFields } from "@/components/competitors/product-scope";
import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { ErrorText } from "@/components/ui/notice";
import { EMPTY_SCOPE_INPUT, type ScopeInput } from "@/lib/monitoring-scope";

/** The form in the "Add a competitor" window. */
export function AddCompetitor({
  onDone,
  onClose,
  openSlots,
}: {
  onDone: (state: CompetitorActionState) => void;
  onClose: () => void;
  /** Slots left, so alternatives cannot be selected past the limit. */
  openSlots: number;
}) {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<CompetitorActionState | null>(null);
  const [scope, setScope] = useState<ScopeInput>(EMPTY_SCOPE_INPUT);
  const alt = useDiscovery();

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <form
        // onSubmit, not a form action: React resets the form after an action, which would
        // blank the product choice and everything typed whenever an add is refused.
        onSubmit={(event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(async () => {
            setState(null);
            const name = String(formData.get("name") ?? "").trim();
            const url = String(formData.get("url") ?? "").trim();
            const result = await addCompetitor(
              { ok: false, error: null, warning: null },
              formData,
            );
            setState(result);
            onDone(result);
            if (result.ok) {
              onClose();
              return;
            }
            // "Real site, wrong platform" gets a second chance: look for a
            // same-category competitor that actually runs on Shopify, rather
            // than leaving the operator with only a dead end.
            if (result.notShopify) {
              alt.start({ mode: "alternatives", name, url });
            }
          });
        }}
        className="flex flex-col gap-5"
      >
        <Field id="competitor-name" label="Name">
          <Input id="competitor-name" name="name" required autoComplete="off" className="w-full" />
        </Field>
        <Field id="competitor-url" label="Store address">
          <Input id="competitor-url" name="url" required inputMode="url" autoComplete="off" placeholder="store.com" className="w-full" />
        </Field>
        <ProductScopeFields value={scope} onChange={setScope} />
        <ErrorText>{state?.error}</ErrorText>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Looking at the store…" : "Add and start first check"}
          </Button>
        </div>
      </form>

      {alt.state.status === "running" ? (
        <DiscoveryProgress state={alt.state} onStop={alt.stop} />
      ) : null}

      {alt.state.hasSearched || alt.state.suggestions.length > 0 ? (
        alt.state.suggestions.length ? (
          <div>
            <CompetitorPicker
              variant="compact"
              heading="Try one of these instead"
              suggestions={alt.state.suggestions}
              rejected={[]}
              belowThreshold={0}
              hasSearched
              openSlots={openSlots}
              onResolved={(ids, outcome) => {
                alt.remove(ids);
                if (outcome === "added") {
                  onDone({ ok: true, error: null, warning: null });
                  onClose();
                }
              }}
            />
          </div>
        ) : alt.state.status === "idle" ? (
          <p className="text-base text-ink-faint">
            {alt.state.error ?? "No monitorable alternative turned up either. You can keep looking and add one by hand once you find a Shopify store."}
          </p>
        ) : null
      ) : null}
    </div>
  );
}
