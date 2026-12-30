"use client";

import { useState, useTransition } from "react";

import { addCompetitor, type CompetitorActionState } from "@/app/actions/competitors";
import { ProductScopeFields } from "@/components/competitors/product-scope";
import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { ErrorText } from "@/components/ui/notice";
import { EMPTY_SCOPE_INPUT, type ScopeInput } from "@/lib/monitoring-scope";

export function AddCompetitor({
  onDone,
  openSlots,
}: {
  onDone: (state: CompetitorActionState) => void;
  /** Slots left, so alternatives cannot be selected past the limit. */
  openSlots: number;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<CompetitorActionState | null>(null);
  const [scope, setScope] = useState<ScopeInput>(EMPTY_SCOPE_INPUT);
  const alt = useDiscovery();

  const reset = () => {
    setState(null);
  };
  const close = () => {
    reset();
    setScope(EMPTY_SCOPE_INPUT);
    setOpen(false);
  };

  if (!open) {
    return (
      <Button
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        Add a competitor
      </Button>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <form
        // onSubmit, not a form action: React resets the form after an action, which would
        // blank the product choice and everything typed whenever an add is refused.
        onSubmit={(event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(async () => {
            reset();
            const name = String(formData.get("name") ?? "").trim();
            const url = String(formData.get("url") ?? "").trim();
            const result = await addCompetitor(
              { ok: false, error: null, warning: null },
              formData,
            );
            setState(result);
            onDone(result);
            if (result.ok) {
              close();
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
        className="flex flex-wrap items-center gap-2.5"
      >
        <Input name="name" required aria-label="Name" placeholder="Name" className="w-full sm:w-44" />
        <Input name="url" required aria-label="Store address" placeholder="https://store.com" className="w-full sm:w-64" />
        <div className="w-full">
          <ProductScopeFields value={scope} onChange={setScope} />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Verifying store…" : "Add and start first check"}
        </Button>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <ErrorText className="w-full">{state?.error}</ErrorText>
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
                  setOpen(false);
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
