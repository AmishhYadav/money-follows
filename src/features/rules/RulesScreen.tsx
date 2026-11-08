import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, DotsThree, Eye, PencilSimple, Plus } from '@phosphor-icons/react';
import { useAccounts, useCategories, useModes, useProfile } from '@/data/hooks';
import { previewRuleBatch, sortRules } from '@core/rules';
import { plural } from '@core/format';
import type { Rule } from '@core/types';
import { useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Switch } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { Empty, Pill, useRules, useTransactions } from '../capture/feature-ui';
import { describeActions, describeCondition, moveRulePriority, toggleRuleEnabled } from './data';
import { RuleSheet } from './RuleSheet';
import { ApplyPreview } from './ApplyPreview';

interface RuleItemProps {
  rule: Rule;
  condition: string;
  actions: string[];
  onEdit: () => void;
  onMore: () => void;
}

/** One rule: tap to edit, switch it on or off, or open its menu for order and preview. */
function RuleItem({ rule, condition, actions, onEdit, onMore }: RuleItemProps) {
  return (
    <li className="row flex items-center pl-4">
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Edit rule ${rule.name}`}
        className="flex min-h-14 min-w-0 flex-1 flex-col items-start gap-1.5 py-3 pr-2 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]"
      >
        <span className={`line-clamp-2 break-words text-body ${rule.enabled ? 'font-medium' : 'text-ink-2'}`}>{rule.name}</span>
        <span className="line-clamp-2 break-words text-footnote text-ink-2">
          {rule.enabled ? '' : 'Off. '}If {condition}
        </span>
        {actions.length ? (
          <span className="flex flex-wrap gap-1.5">
            {actions.map((action) => (
              <Pill key={action} tone="accent">
                {action}
              </Pill>
            ))}
          </span>
        ) : null}
        {rule.applied_count > 0 ? <span className="text-footnote text-ink-3">Applied {plural(rule.applied_count, 'time')}</span> : null}
      </button>
      <div className="flex shrink-0 items-center gap-0.5 self-stretch pr-1 pl-1 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <Switch checked={rule.enabled} onChange={(checked) => toggleRuleEnabled(rule.id, checked)} label={`Rule ${rule.name} is on`} />
        <button
          type="button"
          onClick={onMore}
          aria-label={`More for ${rule.name}`}
          className="pressable grid size-11 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-press"
        >
          <DotsThree size={22} weight="bold" aria-hidden />
        </button>
      </div>
    </li>
  );
}

export function RulesScreen() {
  const rules = useRules();
  const transactions = useTransactions();
  const accounts = useAccounts();
  const categories = useCategories();
  const modes = useModes();
  const profile = useProfile();
  const moneyText = useMoneyText();

  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRules, setPreviewRules] = useState<Rule[] | null>(null);
  const [menuRule, setMenuRule] = useState<Rule | null>(null);

  const orderedRules = useMemo(() => sortRules(rules), [rules]);

  const activePreviewChanges = useMemo(() => {
    const targetRules = previewRules ?? orderedRules.filter((r) => r.enabled);
    return previewRuleBatch(targetRules, transactions);
  }, [previewRules, orderedRules, transactions]);

  // The count on the button is for every active rule; the sheet may show just one.
  const allPreviewCount = useMemo(
    () => previewRuleBatch(orderedRules.filter((r) => r.enabled), transactions).length,
    [orderedRules, transactions],
  );

  const handleOpenNew = () => {
    setEditingRule(null);
    setSheetOpen(true);
  };

  const handleOpenEdit = (rule: Rule) => {
    setEditingRule(rule);
    setSheetOpen(true);
  };

  const handlePreview = (rule: Rule | null) => {
    setPreviewRules(rule ? [rule] : null);
    setPreviewOpen(true);
  };

  const menuIndex = menuRule ? orderedRules.findIndex((r) => r.id === menuRule.id) : -1;
  const menuActions = menuRule
    ? [
        { label: 'Edit rule', icon: <PencilSimple size={18} aria-hidden />, onSelect: () => handleOpenEdit(menuRule) },
        { label: 'See what it would change', icon: <Eye size={18} aria-hidden />, onSelect: () => handlePreview(menuRule) },
        ...(menuIndex > 0 ? [{ label: 'Move up', icon: <ArrowUp size={18} aria-hidden />, onSelect: () => moveRulePriority(menuRule.id, 'up') }] : []),
        ...(menuIndex >= 0 && menuIndex < orderedRules.length - 1
          ? [{ label: 'Move down', icon: <ArrowDown size={18} aria-hidden />, onSelect: () => moveRulePriority(menuRule.id, 'down') }]
          : []),
      ]
    : [];

  const currency = profile?.base_currency ?? 'INR';

  return (
    <Screen
      title="Rules"
      subtitle="Sort new SMS, shortcut and imported entries for you"
      back="Settings"
      backTo="/settings"
      trailing={
        <button type="button" onClick={handleOpenNew} className="pressable flex h-11 items-center gap-1 rounded-full px-3 text-body font-medium text-tint">
          <Plus size={16} weight="bold" aria-hidden />
          New rule
        </button>
      }
    >
      {orderedRules.length === 0 ? (
        <Empty
          title="No rules yet"
          body="A rule files Swiggy and Zomato under Food, or tags small UPI spends, as they arrive."
          action={
            <Button variant="primary" onClick={handleOpenNew}>
              Create your first rule
            </Button>
          }
        />
      ) : (
        <>
          <Section title="Rules" footer="They run from top to bottom. A category you picked yourself is never overwritten.">
            <ul>
              {orderedRules.map((rule) => {
                const condText = rule.conditions
                  .map((c) => describeCondition(c, { accounts, categories, modes, currency, money: (n) => moneyText(n, { currency }) }))
                  .join(rule.match === 'any' ? ' or ' : ' and ');
                return (
                  <RuleItem
                    key={rule.id}
                    rule={rule}
                    condition={condText}
                    actions={describeActions(rule.actions, { accounts, categories, modes })}
                    onEdit={() => handleOpenEdit(rule)}
                    onMore={() => setMenuRule(rule)}
                  />
                );
              })}
            </ul>
          </Section>

          <Section footer="See which existing entries the active rules would change. Nothing changes until you apply.">
            <Row
              icon={<Eye size={17} aria-hidden />}
              title="Preview active rules"
              detail={allPreviewCount > 0 ? plural(allPreviewCount, 'entry', 'entries') : 'Nothing'}
              onClick={() => handlePreview(null)}
              chevron
            />
          </Section>
        </>
      )}

      <RuleSheet open={sheetOpen} onClose={() => setSheetOpen(false)} rule={editingRule} />

      <ActionSheet open={menuRule !== null} onClose={() => setMenuRule(null)} title={menuRule?.name} actions={menuActions} />

      <ApplyPreview
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={previewRules && previewRules.length === 1 ? `Preview "${previewRules[0].name}"` : 'Active rules'}
        changes={activePreviewChanges}
      />
    </Screen>
  );
}

export default RulesScreen;
