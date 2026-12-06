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
    return jsonResponse({ message: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) {
    return jsonResponse({ message: "Please sign in to delete a template." }, 401);
  }

  try {
    const body: unknown = await request.json();
    const templateId =
      typeof body === "object" && body !== null && "templateId" in body
        ? body.templateId
        : null;

    if (typeof templateId !== "string" || !/^[0-9a-f-]{36}$/i.test(templateId)) {
      return jsonResponse({ message: "Choose a valid saved template." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      console.error("Template deletion is missing Supabase environment variables.");
      return jsonResponse({ message: "Template deletion is temporarily unavailable." }, 503);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return jsonResponse({ message: "Please sign in again to delete this template." }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: template, error: templateError } = await adminClient
      .from("templates")
      .select("image_path")
      .eq("id", templateId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (templateError) {
      console.error("Template lookup failed:", templateError.message);
      return jsonResponse({ message: "Could not load the selected template." }, 500);
    }
    if (!template) {
      return jsonResponse({ message: "The selected template was not found." }, 404);
    }

    const { data: deletedTemplate, error: deleteError } = await adminClient
      .from("templates")
      .delete()
      .eq("id", templateId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (deleteError) {
      console.error("Template delete failed:", deleteError.message);
      return jsonResponse({ message: "Could not delete the selected template." }, 500);
    }
    if (!deletedTemplate) {
      return jsonResponse({ message: "The selected template could not be deleted." }, 409);
    }

    const { error: storageError } = await adminClient.storage
      .from("template-images")
      .remove([template.image_path]);

    if (storageError) {
      console.error("Deleted template image cleanup failed:", storageError.message);
      return jsonResponse({
        deleted: true,
        warning: "The template was deleted, but its stored image could not be removed.",
      }, 200);
    }

    return jsonResponse({ deleted: true }, 200);
  } catch (error) {
    console.error("Template deletion failed:", error);
    return jsonResponse({ message: "Could not delete this template. Please try again." }, 500);
  }
});
