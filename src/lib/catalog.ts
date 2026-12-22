import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

export const fmtYER = (n: number) => `${Math.round(n).toLocaleString("ar-YE")} ر.ي`;

export const QUALITY: Record<string, string> = {
  oem: "وكالة أصلي",
  first_grade: "تجاري درجة أولى",
  aftermarket: "بديل معتمد",
  used: "تشليح",
};
export const CONDITION: Record<string, string> = { new: "جديد", used: "تشليح" };

export async function fetchCategories() {
  const { data, error } = await supabase.from("categories").select("*").order("sort_order");
  if (error) throw error;
  return data;
}

export async function fetchMakes() {
  const { data, error } = await supabase
    .from("vehicle_makes")
    .select("id,name_ar,name_en,vehicle_models(id,name_ar,name_en,year_start,year_end)")
    .order("name_ar");
  if (error) throw error;
  return data;
}

export type SearchArgs = {
  q?: string | undefined;
  category?: string | undefined;
  model?: string | undefined;
  year?: number | undefined;
};

export type CatalogFilters = SearchArgs & {
  condition?: string | undefined;
  quality?: string | undefined;
  city?: string | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  sort?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
};
export async function searchCatalogPage(filters: CatalogFilters) {
  const { data, error } = await supabase.rpc("search_catalog_page", { _filters: filters });
  if (error) throw error;
  return catalogPageSchema.parse(data);
}
export async function searchParts(filters: SearchArgs) {
  return (await searchCatalogPage({ ...filters, pageSize: 60 })).items;
}

export async function fetchPart(id: string) {
  const { data, error } = await supabase
    .from("catalog_parts")
    .select(
      "*,categories(name_ar,icon),part_fitments(year_from,year_to,vehicle_models(name_ar,vehicle_makes(name_ar))),seller_offers(*,sellers(*))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    ...data,
    seller_offers: data.seller_offers.filter(
      (offer) => offer.is_active && offer.sellers?.is_verified,
    ),
  };
}

const catalogPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name_ar: z.string(),
      name_en: z.string(),
      oem_number: z.string(),
      image_url: z.string().nullable(),
      is_featured: z.boolean(),
      categories: z.object({ name_ar: z.string(), icon: z.string().nullable() }).nullable(),
      seller_offers: z.array(
        z.object({
          price_yer: z.number(),
          condition: z.string(),
          quality_grade: z.string(),
          is_active: z.boolean(),
          stock_qty: z.number(),
          sellers: z.object({ city: z.string(), name: z.string() }),
        }),
      ),
    }),
  ),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  cities: z.array(z.string()),
});
