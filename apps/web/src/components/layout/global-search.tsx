import { useMemo } from "react"
import { MessagesSquare, Search, Users } from "lucide-react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { allNavItems, type SectionId } from "@/config/navigation"
import { getSearchItems } from "@/services/mock/workspace-service"

interface GlobalSearchProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate: (section: SectionId) => void
}

export function GlobalSearch({
  open,
  onOpenChange,
  onNavigate,
}: GlobalSearchProps) {
  const searchItems = useMemo(() => getSearchItems(), [])
  const leads = searchItems.filter((item) => item.category === "lead")
  const conversations = searchItems.filter(
    (item) => item.category === "conversation",
  )

  const select = (sectionId: SectionId | undefined) => {
    if (sectionId) onNavigate(sectionId)
    onOpenChange(false)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search Relay"
      description="Search pages, leads and conversations in your workspace."
      className="top-[18%] translate-y-0 sm:max-w-[540px]"
    >
      <CommandInput placeholder="Search pages, leads, conversations…" />
      <CommandList className="max-h-[min(420px,60vh)]">
        <CommandEmpty className="py-12 text-center text-caption text-ink-soft">
          No results found. Try a name, company or page.
        </CommandEmpty>

        <CommandGroup heading="Pages">
          {allNavItems.map((item) => {
            const Icon = item.icon

            return (
              <CommandItem
                key={item.id}
                value={`${item.label} ${item.description}`}
                onSelect={() => select(item.id)}
                className="rounded-md px-2 py-1.5"
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-[5px] border border-line bg-paper text-ink-soft">
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <span className="text-body font-medium">{item.label}</span>
                <span className="ml-auto hidden font-mono text-label uppercase tracking-[0.1em] text-ink-muted sm:block">
                  Go to
                </span>
              </CommandItem>
            )
          })}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Leads">
          {leads.map((lead) => (
            <CommandItem
              key={lead.id}
              value={`${lead.label} ${lead.description}`}
              onSelect={() => select(lead.sectionId as SectionId)}
              className="rounded-md px-2 py-1.5"
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-ink-soft">
                <Users className="size-3" aria-hidden="true" />
              </span>
              <span className="text-body font-medium">{lead.label}</span>
              <span className="ml-auto truncate pl-3 text-meta text-ink-soft">
                {lead.description}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Conversations">
          {conversations.map((conversation) => (
            <CommandItem
              key={conversation.id}
              value={`${conversation.label} ${conversation.description}`}
              onSelect={() => select(conversation.sectionId as SectionId)}
              className="rounded-md px-2 py-1.5"
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-[5px] border border-line bg-paper text-ink-soft">
                <MessagesSquare className="size-3.5" aria-hidden="true" />
              </span>
              <span className="text-body font-medium">
                {conversation.label}
              </span>
              <span className="ml-auto hidden truncate pl-3 text-meta text-ink-soft sm:block">
                {conversation.description}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>

      <div className="flex items-center justify-between border-t border-line px-3 py-2">
        <div className="flex items-center gap-1.5 text-meta text-ink-soft">
          <Search className="size-3.5" aria-hidden="true" />
          <span>Search across your workspace</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-label text-ink-muted">
          <span className="rounded-[3px] border border-line bg-paper px-1 py-0.5">
            ↑↓
          </span>
          <span>navigate</span>
          <span className="rounded-[3px] border border-line bg-paper px-1 py-0.5">
            ↵
          </span>
          <span>select</span>
        </div>
      </div>
    </CommandDialog>
  )
}
