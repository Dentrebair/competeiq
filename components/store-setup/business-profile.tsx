"use client";

import { useId, useState, useTransition } from "react";

import { listOwnProducts, saveMerchantProfile, type OwnProductsResult } from "@/app/actions/onboarding";
import { ProductCostsFields } from "@/components/store-setup/product-costs";
import { SetupSection } from "@/components/store-setup/section";
import { Button, quietLink } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { ErrorText } from "@/components/ui/notice";
import {
  CHANNEL_LABEL,
  MARGIN_LABEL,
  MAX_HERO_PRODUCTS,
  MAX_NICHE_CHARS,
  POSTURE_LABEL,
  PRIORITIES_BY_STAGE,
  PRIORITY_LABEL,
  STAGE_OPTIONS,
  sameProduct,
  type BusinessStage,
  type HeroProduct,
  type MarginTier,
  type MerchantProfile,
  type PricingPosture,
  type Priority90d,
  type SalesChannel,
} from "@/lib/merchant-profile";

const LABEL = "block text-sm font-semibold text-ink";

const keys = <T extends string>(options: Record<T, unknown>) => Object.keys(options) as T[];

/** The first question: everything after it depends on the answer, so nothing is chosen for them. */
export function StageChoice({ value, onChange }: { value: BusinessStage | null; onChange: (stage: BusinessStage) => void }) {
  return (
    <SetupSection icon="flag" hue="sky" title="Where is your business today?" answer={value && STAGE_OPTIONS[value].label}>
      <fieldset className="grid min-w-0 gap-3">
        <legend className="sr-only">Where is your business today?</legend>
        {keys(STAGE_OPTIONS).map((stage) => (
          <label
            key={stage}
            className={`flex cursor-pointer items-start gap-3 rounded-xl p-4 transition-colors ${
              value === stage ? "bg-blue-wash ring-2 ring-accent" : "bg-surface-sunken hover:bg-fill"
            }`}
          >
            <input
              type="radio"
              name="stage"
              value={stage}
              checked={value === stage}
              onChange={() => onChange(stage)}
              className="mt-1 size-4 shrink-0 accent-accent"
            />
            <span>
              <span className="block text-base font-semibold text-ink">{STAGE_OPTIONS[stage].label}</span>
              <span className="block text-sm text-ink-muted">{STAGE_OPTIONS[stage].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </SetupSection>
  );
}

/** What the owner sells and how. Which questions are required follows from the stage. */
export function BusinessProfileForm({
  stage,
  profile,
  currency,
  storeVerified,
  onSaved,
}: {
  stage: BusinessStage;
  profile: MerchantProfile;
  currency: string | null;
  storeVerified: boolean;
  onSaved: () => void;
}) {
  const id = useId();
  const [niche, setNiche] = useState(profile.target_niche ?? "");
  const [posture, setPosture] = useState<PricingPosture | "">(profile.pricing_posture ?? "");
  const [chosenPriority, setPriority] = useState<Priority90d | "">(profile.priority_90d ?? "");
  const [channels, setChannels] = useState<SalesChannel[]>(profile.active_channels);
  const [products, setProducts] = useState<HeroProduct[]>(profile.hero_products);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSaving] = useTransition();

  const prelaunch = stage === "early_prelaunch";
  const priorities = PRIORITIES_BY_STAGE[stage];
  // A goal from another stage no longer fits, so the question is open again.
  const priority = chosenPriority && priorities.includes(chosenPriority) ? chosenPriority : "";

  const save = () =>
    startSaving(async () => {
      setStatus(null);
      const result = await saveMerchantProfile({
        stage,
        target_niche: niche,
        pricing_posture: posture || null,
        priority_90d: priority || null,
        active_channels: channels,
        hero_products: products,
      });
      setStatus(
        result.ok
          ? { ok: true, text: "Saved. New alerts, briefings and advice will use these answers." }
          : { ok: false, text: result.error ?? "Couldn't save your answers." },
      );
      if (result.ok) onSaved();
    });

  return (
    <SetupSection icon="bag" hue="pink" title={prelaunch ? "What you're planning" : "How you sell"} answer={profile.stage === stage && priority ? PRIORITY_LABEL[priority] : null}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className="text-base text-ink-muted">All advice is based on these answers. Change them any time.</p>

        <label htmlFor={`${id}-niche`} className={`mt-5 ${LABEL}`}>
          {prelaunch ? "What do you plan to sell?" : "What do you sell? (optional)"}
        </label>
        <Input
          id={`${id}-niche`}
          value={niche}
          required={prelaunch}
          maxLength={MAX_NICHE_CHARS}
          onChange={(event) => setNiche(event.target.value)}
          placeholder="For example: single-origin coffee, cold brew concentrate"
          className="mt-2 w-full"
        />

        <Select
          showLabel
          label="How do you feel about discounts?"
          value={posture}
          required
          onChange={(event) => setPosture(event.target.value as PricingPosture)}
          className="mt-5"
        >
          <option value="" disabled>
            Choose…
          </option>
          {keys(POSTURE_LABEL).map((key) => (
            <option key={key} value={key}>
              {POSTURE_LABEL[key]}
            </option>
          ))}
        </Select>

        <Select
          showLabel
          label="What is your main goal for the next 90 days?"
          value={priority}
          required
          onChange={(event) => setPriority(event.target.value as Priority90d)}
          className="mt-5"
        >
          <option value="" disabled>
            Choose…
          </option>
          {priorities.map((key) => (
            <option key={key} value={key}>
              {PRIORITY_LABEL[key]}
            </option>
          ))}
        </Select>

        <fieldset className="mt-5">
          <legend className={LABEL}>
            {prelaunch
              ? "Where do you plan to sell or advertise? (optional)"
              : `Where do you sell or advertise?${stage === "growth" ? "" : " (optional)"}`}
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {keys(CHANNEL_LABEL).map((channel) => (
              <label
                key={channel}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-md bg-fill px-3.5 py-1 text-sm font-medium text-ink transition-colors hover:bg-fill-hover has-checked:bg-blue-soft has-checked:text-blue-ink has-checked:ring-2 has-checked:ring-inset has-checked:ring-current has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent pointer-coarse:min-h-11"
              >
                <input
                  type="checkbox"
                  checked={channels.includes(channel)}
                  onChange={() =>
                    setChannels((now) => (now.includes(channel) ? now.filter((c) => c !== channel) : [...now, channel]))
                  }
                  className="sr-only"
                />
                {CHANNEL_LABEL[channel]}
              </label>
            ))}
          </div>
        </fieldset>

        {prelaunch ? null : (
          <MainProducts
            products={products}
            onChange={setProducts}
            currency={currency}
            storeVerified={storeVerified}
            optional={stage !== "growth"}
          />
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save answers"}
          </Button>
          {status ? (
            <p role={status.ok ? "status" : "alert"} className={`text-sm ${status.ok ? "text-ink-muted" : "text-red-ink"}`}>
              {status.text}
            </p>
          ) : null}
        </div>
      </form>
    </SetupSection>
  );
}

function MainProducts({
  products,
  onChange,
  currency,
  storeVerified,
  optional,
}: {
  products: HeroProduct[];
  onChange: (next: HeroProduct[]) => void;
  currency: string | null;
  storeVerified: boolean;
  optional: boolean;
}) {
  const id = useId();
  const [store, setStore] = useState<OwnProductsResult | null>(null);
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [loading, startLoading] = useTransition();

  const full = products.length >= MAX_HERO_PRODUCTS;
  const money = (value: number) => `${currency ? `${currency} ` : ""}${value.toFixed(2)}`;
  const has = (product: Pick<HeroProduct, "handle" | "title">) => products.some((p) => sameProduct(p, product));
  const change = (product: HeroProduct, patch: Partial<HeroProduct>) => onChange(products.map((p) => (p === product ? { ...p, ...patch } : p)));
  const remove = (product: Pick<HeroProduct, "handle" | "title">) =>
    onChange(products.filter((p) => !sameProduct(p, product)));

  const typed: HeroProduct = {
    title: name.trim(),
    handle: null,
    price: price.trim() === "" ? null : Number(price),
    category: null,
    margin_tier: null,
  };
  const canAdd = typed.title !== "" && !full && !has(typed);
  const add = () => {
    if (!canAdd) return;
    onChange([...products, typed]);
    setName("");
    setPrice("");
  };

  const shown = store?.ok
    ? store.products.filter((p) => p.title.toLowerCase().includes(filter.trim().toLowerCase()))
    : [];

  return (
    <fieldset className="mt-5">
      <legend className={LABEL}>Your main products{optional ? " (optional)" : ""}</legend>
      <p className="mt-1 text-sm text-ink-muted">
        Pick 1 to {MAX_HERO_PRODUCTS}. They are used to say what a competitor&apos;s change means for you.
      </p>

      {products.length ? (
        <ul className="mt-3 grid gap-2">
          {products.map((product) => (
            <li
              key={product.handle ?? product.title}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-sunken px-4 py-2.5"
            >
              <span className="min-w-0 flex-1 basis-40 text-base text-ink">
                {product.title}
                {product.price === null ? null : (
                  <span className="tabular text-sm text-ink-muted"> · {money(product.price)}</span>
                )}
              </span>
              <Select
                label={`Margin on ${product.title}`}
                value={product.margin_tier ?? ""}
                onChange={(event) => change(product, { margin_tier: (event.target.value || null) as MarginTier | null })}
              >
                <option value="">Margin not given</option>
                {keys(MARGIN_LABEL).map((tier) => (
                  <option key={tier} value={tier}>
                    {MARGIN_LABEL[tier]}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                aria-label={`Remove ${product.title}`}
                onClick={() => remove(product)}
                className={`text-sm ${quietLink}`}
              >
                Remove
              </button>
              <ProductCostsFields product={product} onChange={(costs) => change(product, { costs })} />
            </li>
          ))}
        </ul>
      ) : null}

      {storeVerified && !store?.ok ? (
        <Button
          variant="soft"
          tone="blue"
          disabled={loading}
          onClick={() => startLoading(async () => setStore(await listOwnProducts()))}
          className="mt-3"
        >
          {loading ? "Reading your store…" : "Choose from my store"}
        </Button>
      ) : null}
      <ErrorText className="mt-2">{store && !store.ok ? store.error : null}</ErrorText>

      {store?.ok ? (
        <div className="mt-3 rounded-xl bg-surface-sunken p-3">
          <Input
            type="search"
            aria-label="Search your products"
            placeholder="Search your products"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className="w-full"
          />
          <ul className="mt-2 max-h-64 overflow-y-auto">
            {shown.map((product) => (
              <li key={product.handle}>
                <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-fill">
                  <input
                    type="checkbox"
                    checked={has(product)}
                    disabled={full && !has(product)}
                    onChange={() =>
                      has(product) ? remove(product) : onChange([...products, { ...product, margin_tier: null }])
                    }
                    className="mt-1 size-4 shrink-0 accent-accent"
                  />
                  <span className="text-base text-ink">
                    {product.title}
                    {product.price === null ? null : (
                      <span className="tabular text-sm text-ink-muted"> · {money(product.price)}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {shown.length === 0 ? <p className="px-2 py-1.5 text-sm text-ink-muted">Nothing matches that.</p> : null}
          <p className="mt-2 text-sm text-ink-muted">
            {store.mayHaveMore
              ? `These are your newest ${store.products.length} products. Your store may have more, so add any that are missing by name.`
              : `We read ${store.products.length} ${store.products.length === 1 ? "product" : "products"} from your store.`}
          </p>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <Input
          id={`${id}-name`}
          aria-label="Product name"
          placeholder="Or add one by name"
          value={name}
          maxLength={200}
          disabled={full}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
          className="flex-1 basis-48"
        />
        <Input
          type="number"
          min={0}
          step="0.01"
          aria-label="Price"
          placeholder="Price"
          value={price}
          disabled={full}
          onChange={(event) => setPrice(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
          className="w-28"
        />
        <Button variant="soft" tone="blue" icon="plus" onClick={add} disabled={!canAdd}>
          Add
        </Button>
      </div>
      {full ? <p className="mt-2 text-sm text-ink-muted">That&apos;s the most you can choose. Remove one to add another.</p> : null}
    </fieldset>
  );
}
