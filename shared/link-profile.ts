import { z } from "zod";

/** Server-built preview from a public URL. */
export const linkDerivedProfileSchema = z.object({
  displayName: z.string(),
  title: z.string().nullable(),
  summary: z.string(),
  sourceUrl: z.string(),
  /** False since we only read the page itself. Interviews saved earlier can still say true. */
  fromSearch: z.boolean(),
});

export type LinkDerivedProfile = z.infer<typeof linkDerivedProfileSchema>;
