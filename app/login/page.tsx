import Link from "next/link";

import { Headline } from "@/components/ui/brand";
import { Centered } from "@/components/ui/centered";

import { LoginForm } from "./login-form";

/**
 * `searchParams` is a Promise in Next 16 — synchronous access was removed, not
 * deprecated. `PageProps<"/login">` is a generated global type that types the
 * promise correctly for this route.
 */
export default async function LoginPage(props: PageProps<"/login">) {
  const params = await props.searchParams;
  const raw = params.next;
  const next = typeof raw === "string" ? raw : "/";

  return (
    <Centered
      above={
        <div className="mb-8 text-center">
          <h1 className="text-[34px] font-extrabold leading-[1.08] tracking-[-0.025em]">
            <Headline>Know when a rival moves</Headline>
          </h1>
          <p className="mt-3 text-base">Sign in to see what your competitors changed.</p>
        </div>
      }
      below={
        <div className="on-blue mt-6 text-center text-sm text-on-solid">
          <p>By invitation. Can&rsquo;t sign in? Ask the person who invited you.</p>
          <Link href="/welcome" className="mt-1 inline-flex min-h-11 items-center font-medium underline decoration-1 underline-offset-4">
            New here? See what it does
          </Link>
        </div>
      }
    >
      <LoginForm next={next} />
    </Centered>
  );
}
