import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fetchRoles, putRole, ROLES, type PersonWithRole, type Role } from "./roles-api";

const SMALL_CAPS = "text-[10px] uppercase tracking-widest text-muted-foreground";
const SHOWN = 50;

function matches(p: PersonWithRole, words: string): boolean {
  return `${p.firstName} ${p.lastName} ${p.email}`.toLowerCase().includes(words);
}

export default function RolesTab() {
  const [search, setSearch] = useState("");
  // People whose role was just changed stay in view, also when they became a member.
  const [changed, setChanged] = useState<string[]>([]);
  const rolesQuery = useQuery({ queryKey: ["admin-roles"], queryFn: fetchRoles, refetchOnMount: "always" });

  if (!rolesQuery.data) {
    return rolesQuery.error ? (
      <p role="alert" className="text-xs text-destructive">{rolesQuery.error.message}</p>
    ) : (
      <p className="text-xs text-muted-foreground uppercase tracking-widest">Loading roles…</p>
    );
  }

  const words = search.trim().toLowerCase();
  const found = rolesQuery.data.filter((p) =>
    words ? matches(p, words) : p.role !== "member" || p.listedAs || changed.includes(p.id),
  );

  return (
    <div className="border border-border p-4 space-y-4">
      <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
        Reviewers can read the fellowship list. Admins can do that too, and can see and change everything on
        these pages, roles included. A change counts right away.
      </p>
      <label className="block max-w-md space-y-1">
        <span className={SMALL_CAPS}>Find someone by name or email</span>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="rounded-none font-mono text-sm"
          autoComplete="off"
        />
      </label>
      <p role="status" className={SMALL_CAPS}>
        {!words
          ? "People with extra access"
          : found.length > SHOWN
            ? `${found.length} people found. The first ${SHOWN} are here, so type a little more.`
            : `${found.length} ${found.length === 1 ? "person" : "people"} found`}
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {found.slice(0, SHOWN).map((p) => (
          <PersonRow
            key={p.id}
            person={p}
            onChanged={() => setChanged((ids) => (ids.includes(p.id) ? ids : [...ids, p.id]))}
          />
        ))}
      </ul>
    </div>
  );
}

function PersonRow({ person, onChanged }: { person: PersonWithRole; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const [choice, setChoice] = useState<Role | null>(null);
  const role = choice ?? person.role;
  const name = `${person.firstName} ${person.lastName}`.trim();

  const mutation = useMutation({
    // Without a connection, say so now. Waiting would save the change later, when nobody expects it.
    networkMode: "always",
    mutationFn: (to: Role) => putRole(person.id, { from: person.role, role: to }),
    onSuccess: (saved) => {
      onChanged();
      setChoice((now) => (now === saved ? null : now));
      queryClient.setQueryData<PersonWithRole[]>(["admin-roles"], (people) =>
        people?.map((p) => (p.id === person.id ? { ...p, role: saved } : p)),
      );
      // The accounts tab shows roles too.
      queryClient.invalidateQueries({ queryKey: ["admin-summary"] });
    },
    // Someone else may have changed it, so show how it is now. What was chosen stays chosen.
    onError: () => queryClient.invalidateQueries({ queryKey: ["admin-roles"] }),
  });
  const nothingToSave = role === person.role || mutation.isPending;

  return (
    <li className="py-3 flex flex-col md:flex-row md:items-start md:justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <p className="text-sm">
          {name}
          {person.isYou ? " (you)" : ""}
        </p>
        <p className="text-xs text-muted-foreground break-all">{person.email}</p>
        {person.listedAs ? (
          <p className="text-xs max-w-md">
            {person.listedAs === "admin" ? "Admin" : "Reviewer"} through the address list in the settings.
            Changing the role here doesn't take that away.
          </p>
        ) : null}
      </div>
      <div className="space-y-1 md:w-72 shrink-0">
        {person.isYou ? (
          <p className="text-xs">
            <span className="uppercase tracking-wider">{person.role}</span>
            <span className="block text-muted-foreground mt-1">Another admin can change your role.</span>
          </p>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!nothingToSave) mutation.mutate(role);
            }}
          >
            <select
              aria-label={`Role for ${name}`}
              value={role}
              onChange={(e) => {
                setChoice(e.target.value as Role);
                if (!mutation.isPending) mutation.reset();
              }}
              className="flex-1 min-w-0 border border-border bg-background px-2 h-9 text-xs"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {/* Not `disabled`, which would drop the keyboard's place in the list after each save. */}
            <Button
              type="submit"
              variant="outline"
              aria-disabled={nothingToSave}
              aria-label={`Save the role for ${name}`}
              className={cn("h-9 rounded-none text-xs uppercase tracking-wider", nothingToSave && "opacity-50")}
            >
              {mutation.isPending ? "Saving…" : "Save"}
            </Button>
          </form>
        )}
        <p role="status" className="text-xs">
          {mutation.isSuccess ? `Saved. ${name} is now ${mutation.data === "admin" ? "an" : "a"} ${mutation.data}.` : ""}
        </p>
        <p role="alert" className="text-xs text-destructive">
          {mutation.isError ? `Not saved. ${mutation.error.message}` : ""}
        </p>
      </div>
    </li>
  );
}
