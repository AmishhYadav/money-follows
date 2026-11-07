import { useMemo, useState } from 'react';
import { Screen, Section, Card, Pill, Empty } from '@/ui/Screen';
import { Switch } from '@/ui/Controls';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/icons';
import {
  useAccounts,
  useCategories,
  useModes,
  useProfile,
  useRules,
  useTransactions,
} from '@/data/hooks';
import { previewRuleBatch, sortRules } from '@core/rules';
import type { Rule } from '@core/types';
import {
  describeActions,
  describeCondition,
  moveRulePriority,
  toggleRuleEnabled,
} from './data';
import { RuleSheet } from './RuleSheet';
import { ApplyPreview } from './ApplyPreview';

export function RulesScreen() {
  const rules = useRules();
  const transactions = useTransactions();
  const accounts = useAccounts();
  const categories = useCategories();
  const modes = useModes();
  const profile = useProfile();

  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRules, setPreviewRules] = useState<Rule[] | null>(null);

  const orderedRules = useMemo(() => sortRules(rules), [rules]);

  const allPreviewChanges = useMemo(
    () => previewRuleBatch(orderedRules.filter((r) => r.enabled), transactions),
    [orderedRules, transactions],
  );

  const activePreviewChanges = useMemo(() => {
    const targetRules = previewRules ?? orderedRules.filter((r) => r.enabled);
    return previewRuleBatch(targetRules, transactions);
  }, [previewRules, orderedRules, transactions]);

  const handleOpenNew = () => {
    setEditingRule(null);
    setSheetOpen(true);
  };

  const handleOpenEdit = (rule: Rule) => {
    setEditingRule(rule);
    setSheetOpen(true);
  };

  const handlePreviewAll = () => {
    setPreviewRules(null);
    setPreviewOpen(true);
  };

  const handlePreviewSingle = (rule: Rule) => {
    setPreviewRules([rule]);
    setPreviewOpen(true);
  };

  return (
    <Screen
      title="Rules"
      subtitle="Categorise incoming SMS, shortcuts, and imports automatically"
      back
      actions={
        <div style={{ display: 'flex', gap: 8 }}>
          <Button
            size="sm"
            variant="secondary"
            onClick={handlePreviewAll}
          >
            Preview ({allPreviewChanges.length})
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Icon name="plus" size={15} />}
            onClick={handleOpenNew}
          >
            New rule
          </Button>
        </div>
      }
    >
      <Section
        title="Priority order"
        subtitle="Top rules run first. Hand-picked categories on existing entries are never overwritten."
      >
        {orderedRules.length === 0 ? (
          <Empty
            title="No rules yet"
            body="Create a rule to automatically categorise Swiggy, Zomato, metro rides, or small UPI spends."
            action={
              <Button variant="primary" size="sm" onClick={handleOpenNew}>
                Create your first rule
              </Button>
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {orderedRules.map((rule, idx) => {
              const condText = rule.conditions
                .map((c) =>
                  describeCondition(c, {
                    accounts,
                    categories,
                    modes,
                    currency: profile?.currency ?? 'INR',
                  }),
                )
                .join(rule.match === 'any' ? ' OR ' : ' AND ');
              const actionBadges = describeActions(rule.actions, {
                accounts,
                categories,
                modes,
              });

              return (
                <Card
                  key={rule.id}
                  style={{
                    opacity: rule.enabled ? 1 : 0.65,
                    transition: 'opacity var(--dur) var(--ease)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 10,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(rule)}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer',
                          color: 'inherit',
                          flex: 1,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: 'var(--text-md)' }}>
                            {rule.name}
                          </span>
                          <Pill>#{idx + 1}</Pill>
                          {rule.applied_count > 0 && (
                            <Pill tone="neutral">{rule.applied_count} applied</Pill>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 'var(--text-xs)',
                            color: 'var(--ink-secondary)',
                            marginTop: 4,
                          }}
                        >
                          If {condText}
                        </div>
                      </button>

                      <Switch
                        checked={rule.enabled}
                        onChange={(checked) => toggleRuleEnabled(rule.id, checked)}
                        label={`Enable rule ${rule.name}`}
                      />
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {actionBadges.map((badge, bIdx) => (
                          <Pill key={bIdx} tone="accent">
                            {badge}
                          </Pill>
                        ))}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={idx === 0}
                          aria-label={`Move ${rule.name} up`}
                          onClick={() => moveRulePriority(rule.id, 'up')}
                        >
                          <Icon name="arrow-up" size={14} />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={idx === orderedRules.length - 1}
                          aria-label={`Move ${rule.name} down`}
                          onClick={() => moveRulePriority(rule.id, 'down')}
                        >
                          <Icon name="arrow-down" size={14} />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handlePreviewSingle(rule)}
                        >
                          Run
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleOpenEdit(rule)}
                        >
                          Edit
                        </Button>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </Section>

      <RuleSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        rule={editingRule}
      />

      <ApplyPreview
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={
          previewRules && previewRules.length === 1
            ? `Preview "${previewRules[0].name}"`
            : 'Preview all active rules'
        }
        changes={activePreviewChanges}
      />
    </Screen>
  );
}

export default RulesScreen;
