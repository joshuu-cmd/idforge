import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ code: "method_not_allowed", message: "Method not allowed." }, 405);
  }

  try {
    const { username: rawUsername, password } = await request.json();
    const username = typeof rawUsername === "string" ? rawUsername.trim().toLowerCase() : "";
    const email = `${username}@users.idforge.invalid`;

    if (
      !/^[a-z0-9_]{3,30}$/.test(username)
    ) {
      return jsonResponse({
        code: "invalid_username",
        message: "Username must be 3–30 characters using letters, numbers, or underscores.",
      }, 400);
    }

    if (typeof password !== "string" || password.length < 8) {
      return jsonResponse({
        code: "password_too_short",
        message: "Password must be at least 8 characters.",
      }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      console.error("Username registration function is missing Supabase environment variables.");
      return jsonResponse({
        code: "service_unavailable",
        message: "Registration is temporarily unavailable. Please try again later.",
      }, 500);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: existingProfile, error: usernameLookupError } = await adminClient
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();

    if (usernameLookupError) {
      console.error("Username availability check failed:", usernameLookupError.message);
      return jsonResponse({
        code: "username_check_failed",
        message: "Couldn't check username availability. Please try again.",
      }, 500);
    }

    if (existingProfile) {
      return jsonResponse({
        code: "username_taken",
        message: "That username is already taken.",
      }, 409);
    }

    const { error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { username },
    });

    if (createError) {
      if (createError.code === "email_exists" || createError.code === "user_already_exists") {
        return jsonResponse({
          code: "username_taken",
          message: "That username is already taken.",
        }, 409);
      }

      console.error("Account creation failed:", createError.message);
      return jsonResponse({
        code: "account_creation_failed",
        message: "Could not create your account. Please try again.",
      }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });

    if (error || !data.session) {
      console.error("New account sign-in failed:", error?.message ?? "No session returned.");
      return jsonResponse({
        code: "automatic_sign_in_failed",
        message: "Your account was created, but automatic sign-in failed. Please log in.",
      }, 500);
    }

    return jsonResponse({
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      },
    }, 200);
  } catch (error) {
    console.error("Username registration failed:", error);
    return jsonResponse({
      code: "registration_failed",
      message: "Could not create your account. Please try again.",
    }, 500);
  }
});
