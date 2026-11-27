import { companionApi, value } from "../../../../handler";
import { translate } from "@/services/language-input";
import { isLanguageLocale } from "@/types/language";
import { getServerSupabase } from "../../../../../../../services/supabase";

export function POST(
  request: Request,
  context: { params: Promise<{ id: string; messageId: string }> },
) {
  return companionApi(request, async ({ client, user }) => {
    const { id, messageId } = await context.params;
    const { locale } = await request.json();
    if (!isLanguageLocale(locale)) throw new TypeError("invalid language");
    const row = value(
      await client
        .from("room_messages")
        .select("id,original,language,translations")
        .eq("room_id", id)
        .eq("id", messageId)
        .maybeSingle(),
    );
    if (!row) throw { code: "42501" };
    if (row.language===locale) return { text: row.original };
    if (row.translations[locale]) return { text: row.translations[locale] };
    const result = await translate(row.original, locale);
    if (result.kind === "error") return { text: null };
    value(
      await getServerSupabase().rpc("save_room_translation", {
        p_room: id,
        p_message: messageId,
        p_actor: user.id,
        p_locale: locale,
        p_text: result.text,
      }),
    );
    return { text: result.text };
  });
}
