import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { pool } from "@/db";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * Root: sends anonymous visitors to the setup wizard when no admin exists yet,
 * to the login page otherwise, and signed-in users straight to the chat.
 */
export default async function Home() {
  const user = await currentUser();
  if (user) redirect("/chat");

  let adminExists = false;
  try {
    const res = await pool.query<{ count: string }>("select count(*)::text as count from users");
    adminExists = Number(res.rows[0]?.count ?? 0) > 0;
  } catch {
    adminExists = false;
  }

  if (!adminExists) {
    try {
      const s = await getSettings();
      if (s.setup.status !== "READY") redirect("/setup");
    } catch {
      redirect("/setup");
    }
    redirect("/setup");
  }

  redirect("/login");
}
