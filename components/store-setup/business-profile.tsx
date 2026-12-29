"use client";

import { useId, useState, useTransition } from "react";

import { listOwnProducts, saveMerchantProfile, type OwnProductsResult } from "@/app/actions/onboarding";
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

const FIELD =
  "rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:opacity-60";
const LABEL = "block text-sm font-semibold text-ink";
const QUIET_BUTTON =
  "rounded-lg border border-border px-4 py-2.5 text-base font-semibold text-ink-muted transition-colors hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-60";

const keys = <T extends string>(options: Record<T, unknown>) => Object.keys(options) as T[];

/** The first question: everything after it depends on the answer, so nothing is chosen for them. */
export function StageChoice({
  value,
  onChange,
}: {
  value: BusinessStage | null;
  onChange: (stage: BusinessStage) => void;
}) {
  return (
    <fieldset className="mb-6 rounded-2xl border border-border bg-surface p-6 shadow-sm">
      <legend className="sr-only">Where is your business today?</legend>
      <h2 aria-hidden className="text-xl font-bold tracking-tight text-ink">
        Where is your business today?
      </h2>
      <div className="mt-4 grid gap-3">
        {keys(STAGE_OPTIONS).map((stage) => (
          <label
            key={stage}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
              value === stage ? "border-accent bg-accent-wash/40" : "border-border hover:border-border-strong"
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
      </div>
    </fieldset>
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
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      className="mb-6 rounded-2xl border border-border bg-surface p-6 shadow-sm"
    >
      <h2 className="text-xl font-bold tracking-tight text-ink">{prelaunch ? "What you're planning" : "How you sell"}</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-muted">
        The AI is told these answers whenever it writes advice for you. You can change them at any time.
      </p>

      <label htmlFor={`${id}-niche`} className={`mt-5 ${LABEL}`}>
        {prelaunch ? "What do you plan to sell?" : "What do you sell? (optional)"}
      </label>
      <input
        id={`${id}-niche`}
        value={niche}
        required={prelaunch}
        maxLength={MAX_NICHE_CHARS}
        onChange={(event) => setNiche(event.target.value)}
        placeholder="For example: single-origin coffee, cold brew concentrate"
        className={`mt-2 w-full ${FIELD}`}
      />

      <label htmlFor={`${id}-posture`} className={`mt-5 ${LABEL}`}>
        How do you feel about discounts?
      </label>
      <select
        id={`${id}-posture`}
        value={posture}
        required
        onChange={(event) => setPosture(event.target.value as PricingPosture)}
        className={`mt-2 w-full ${FIELD}`}
      >
        <option value="" disabled>
          Choose…
        </option>
        {keys(POSTURE_LABEL).map((key) => (
          <option key={key} value={key}>
            {POSTURE_LABEL[key]}
          </option>
        ))}
      </select>

      <label htmlFor={`${id}-priority`} className={`mt-5 ${LABEL}`}>
        What is your main goal for the next 90 days?
      </label>
      <select
        id={`${id}-priority`}
        value={priority}
        required
        onChange={(event) => setPriority(event.target.value as Priority90d)}
        className={`mt-2 w-full ${FIELD}`}
      >
        <option value="" disabled>
          Choose…
        </option>
        {priorities.map((key) => (
          <option key={key} value={key}>
            {PRIORITY_LABEL[key]}
          </option>
        ))}
      </select>

      <fieldset className="mt-5">
        <legend className={LABEL}>
          {prelaunch
            ? "Where do you plan to sell or advertise? (optional)"
            : `Where do you sell or advertise?${stage === "growth" ? "" : " (optional)"}`}
        </legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {keys(CHANNEL_LABEL).map((channel) => (
            <label
              key={channel}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5 hover:bg-surface-sunken"
            >
              <input
                type="checkbox"
                checked={channels.includes(channel)}
                onChange={() =>
                  setChannels((now) => (now.includes(channel) ? now.filter((c) => c !== channel) : [...now, channel]))
                }
                className="mt-1 size-4 shrink-0 accent-accent"
              />
              <span className="text-base text-ink">{CHANNEL_LABEL[channel]}</span>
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
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-solid px-4 py-2.5 text-base font-semibold text-solid-ink transition-colors hover:bg-solid-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save answers"}
        </button>
        {status ? (
          <p role={status.ok ? "status" : "alert"} className={`text-sm ${status.ok ? "text-ink-muted" : "text-sev-critical"}`}>
            {status.text}
          </p>
        ) : null}
      </div>
    </form>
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
        The ones that matter most to you, from 1 to {MAX_HERO_PRODUCTS}. The AI uses them to say what a
        competitor&apos;s change means for you.
      </p>

      {products.length ? (
        <ul className="mt-3 grid gap-2">
          {products.map((product) => (
            <li
              key={product.handle ?? product.title}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border px-3 py-2"
            >
              <span className="min-w-0 flex-1 basis-40 text-base text-ink">
                {product.title}
                {product.price === null ? null : (
                  <span className="tabular text-sm text-ink-muted"> · {money(product.price)}</span>
                )}
              </span>
              <select
                aria-label={`Margin on ${product.title}`}
                value={product.margin_tier ?? ""}
                onChange={(event) =>
                  onChange(
                    products.map((p) =>
                      p === product ? { ...p, margin_tier: (event.target.value || null) as MarginTier | null } : p,
                    ),
                  )
                }
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-ink"
              >
                <option value="">Margin not given</option>
                {keys(MARGIN_LABEL).map((tier) => (
                  <option key={tier} value={tier}>
                    {MARGIN_LABEL[tier]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={`Remove ${product.title}`}
                onClick={() => remove(product)}
                className="text-sm font-medium text-ink-muted hover:text-ink"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {storeVerified && !store?.ok ? (
        <button
          type="button"
          disabled={loading}
          onClick={() => startLoading(async () => setStore(await listOwnProducts()))}
          className={`mt-3 ${QUIET_BUTTON}`}
        >
          {loading ? "Reading your store…" : "Choose from my store"}
        </button>
      ) : null}
      {store && !store.ok ? (
        <p role="alert" className="mt-2 text-sm text-sev-critical">
          {store.error}
        </p>
      ) : null}

      {store?.ok ? (
        <div className="mt-3 rounded-lg border border-border p-3">
          <input
            type="search"
            aria-label="Search your products"
            placeholder="Search your products"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className={`w-full ${FIELD}`}
          />
          <ul className="mt-2 max-h-64 overflow-y-auto">
            {shown.map((product) => (
              <li key={product.handle}>
                <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-surface-sunken">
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
        <input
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
          className={`min-w-0 flex-1 basis-48 ${FIELD}`}
        />
        <input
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
          className={`w-28 ${FIELD}`}
        />
        <button type="button" onClick={add} disabled={!canAdd} className={QUIET_BUTTON}>
          Add
        </button>
      </div>
      {full ? <p className="mt-2 text-sm text-ink-muted">That&apos;s the most you can choose. Remove one to add another.</p> : null}
    </fieldset>
  );
}
