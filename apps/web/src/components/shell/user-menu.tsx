'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@comprobify/ui/components/dropdown-menu';
import { cn } from '@comprobify/ui/lib/utils';
import { ChevronsUpDown, ExternalLink, LogOut, type LucideIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef } from 'react';
import { signOutAction } from '@/app/[locale]/(app)/actions';
import { Link } from '@/i18n/navigation';

export type UserMenuLink = {
  href: string;
  label: string;
  icon: LucideIcon;
  // Opens in a new tab: the guide is another site.
  external?: boolean;
};

const initialsOf = (name: string, email: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || email.slice(0, 2).toUpperCase();

// The sidebar's foot: who is signed in, with the account, help and sign-out behind it, so the
// name has the whole width instead of sharing it with a row of icons.
export function UserMenu({
  user,
  badge,
  links,
  version,
  showLabels,
  onOpenChange,
}: {
  user: { name: string; email: string };
  // The role in the company, or the platform's own label.
  badge: string;
  links: UserMenuLink[];
  version: string;
  // False on the collapsed sidebar: the avatar alone, the menu opening beside it.
  showLabels: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations('nav');
  const locale = useLocale();
  const signOut = useRef<HTMLFormElement>(null);
  const itemClass = 'w-full gap-2 px-2 py-1.5';

  return (
    <>
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          className={cn(
            'flex w-full items-center gap-2 rounded-md p-1.5 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-accent',
            !showLabels && 'justify-center',
          )}
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sidebar-primary text-xs font-semibold text-sidebar-primary-foreground select-none"
            aria-hidden
          >
            {initialsOf(user.name, user.email)}
          </span>
          {showLabels && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-sidebar-foreground">
                  {user.name}
                </span>
                <span className="mt-0.5 inline-flex items-center rounded bg-sidebar-primary/15 px-1.5 py-0.5 text-2xs leading-none font-medium text-sidebar-foreground">
                  {badge}
                </span>
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-sidebar-muted" aria-hidden />
            </>
          )}
          {/* Named by what it shows, as WCAG 2.5.3 asks; collapsed, the name is read only. */}
          <span className="sr-only">
            {!showLabels && user.name}, {t('userMenu')}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={showLabels ? 'top' : 'right'}
          align={showLabels ? 'start' : 'end'}
          sideOffset={8}
          className="w-60"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel className="px-2 py-1.5">
              <span className="block truncate text-sm font-medium text-foreground">
                {user.name}
              </span>
              <span className="block truncate text-xs font-normal">{user.email}</span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          {links.map(({ href, label, icon: Icon, external }) => (
            <DropdownMenuItem
              key={href}
              className={itemClass}
              render={
                external ? <a href={href} target="_blank" rel="noopener" /> : <Link href={href} />
              }
            >
              <Icon aria-hidden />
              <span className="flex-1">{label}</span>
              {external && <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem className={itemClass} onClick={() => signOut.current?.requestSubmit()}>
            <LogOut aria-hidden />
            {t('signOut')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <p className="px-2 py-1.5 text-xs text-muted-foreground">{t('version', { version })}</p>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu, which unmounts on close before a form inside it could submit. */}
      <form ref={signOut} action={signOutAction} hidden>
        <input type="hidden" name="locale" value={locale} />
      </form>
    </>
  );
}
