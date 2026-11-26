"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";

export default function SessionControl() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (!user) return null;
  const username = user.email?.split("@")[0] ?? "Usuario";

  return (
    <div className="flex items-center justify-end gap-3 border-b border-[#2b3b46] bg-[#17232d] px-5 py-3 text-sm text-slate-300">
      <span className="max-w-[60vw] truncate">{username}</span>
      <button
        onClick={signOut}
        className="rounded-lg border border-[#40515d] px-3 py-2 hover:bg-[#263640]"
      >
        Cerrar sesión
      </button>
    </div>
  );
}
