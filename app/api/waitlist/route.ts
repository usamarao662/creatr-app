import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const emailRaw = typeof body === "object" && body !== null && "email" in body ? String((body as { email: unknown }).email) : "";
  const email = normalizeEmail(emailRaw);

  if (!email || email.length < 5 || email.length > 320) {
    return Response.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
  }
  if (!EMAIL_RE.test(email)) {
    return Response.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.from("waitlist").insert({ email });

    if (error) {
      const msg = error.message?.toLowerCase() ?? "";
      const code = (error as { code?: string }).code;
      if (code === "23505" || msg.includes("duplicate") || msg.includes("unique")) {
        return Response.json({ ok: true, duplicate: true });
      }
      console.error("[waitlist] insert failed", { code, message: error.message });
      return Response.json({ ok: false, error: "Could not save right now. Try again in a moment." }, { status: 500 });
    }

    return Response.json({ ok: true, duplicate: false });
  } catch (e) {
    console.error("[waitlist] unexpected", e);
    return Response.json({ ok: false, error: "Something went wrong." }, { status: 500 });
  }
}
