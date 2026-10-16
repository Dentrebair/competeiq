# What Apify can scrape

## Short answer

Apify is a platform for running individual web-scraping programs called
**Actors**; it is not one scraper that automatically works on every website.
Each Actor has its own supported websites, input format, and output. A general
web crawler can start from URLs, while a Shopify catalogue Actor is designed
for Shopify stores. Whether a particular site can be scraped successfully also
depends on what the site makes publicly accessible and whether it blocks the
requests.

## What this means for REAL-LEAD

The worker currently runs one fixed Actor,
[`trovevault/shopify-products-scraper`](https://apify.com/trovevault/shopify-products-scraper),
and passes the competitor URL as that Actor's `domains` input
([`start-scrape.ts`](../worker/handlers/start-scrape.ts)). That input selects
which Shopify store the run should process; it does not make this Actor a
general-purpose scraper or establish an Apify-wide domain allowlist.

The Actor's documentation says it accepts one or more store domains, returns
public Shopify catalogue data, and does not crawl non-Shopify platforms such as
WooCommerce, Magento, BigCommerce, or Amazon. Password-protected, wholesale,
restricted, or otherwise unavailable catalogues may not be exposed. So the
current product-monitoring pipeline should be described as supporting
**compatible public Shopify storefronts**, not arbitrary websites.

For other platforms or data types, REAL-LEAD needs a suitable Actor (or a
purpose-built one) and an integration that handles that Actor's input and
output. For example, the [Apify Website Content Crawler](https://apify.com/apify/website-content-crawler)
is a more general crawler that accepts start URLs; its capabilities still
depend on its documented scope and the target site's access restrictions.
Facebook Ads Library, Trustpilot, and website-change monitoring are not made
available just by using Apify; they need their own supported collection
approach.

## Why a supported site can still fail

Compatibility is not a guarantee of access or complete results. Websites may
return access-denied responses, CAPTCHAs, redirects, timeouts, empty results,
or fake results as anti-scraping measures. The Shopify Actor says its output is
limited to public catalogue data and recommends checking the target site's
terms and the intended use case. Do not treat proxy use or a successful run
status as proof that every requested record is available.

## Sources

First-party Apify documentation and the Actor's own documentation, checked
October 16, 2026:

- [Actor input and output](https://docs.apify.com/actors/running/input-and-output) — each Actor accepts input that tells it what to do; read its README for output details.
- [Run Actor API](https://docs.apify.com/api/v2/actors-runs-post.md) — the JSON request payload is passed to the selected Actor as its input.
- [Shopify Products Scraper](https://apify.com/trovevault/shopify-products-scraper) — supported domain input, Shopify-only platform coverage, public-catalogue limitations, and troubleshooting.
- [Website Content Crawler](https://apify.com/apify/website-content-crawler) — example of a general-purpose URL-based crawler.
- [Anti-scraping techniques](https://docs.apify.com/academy/anti-scraping/techniques) — examples of blocks and misleading or empty responses sites may return.
