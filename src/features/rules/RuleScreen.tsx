import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { Eye } from '@phosphor-icons/react';
import { previewRuleBatch } from '@core/rules';
import { useBack } from '@/lib/nav';
import { Button } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { Empty, useRule, useTransactions } from '../capture/feature-ui';
import { RuleEditorForm } from './RuleSheet';
import { ApplyPreview } from './ApplyPreview';

export function RuleScreen() {
  const { id } = useParams<{ id: string }>();
  const goBack = useBack('/settings/rules');
  const isNew = !id || id === 'new';
  const existingRule = useRule(isNew ? undefined : id);
  const transactions = useTransactions();

  const [previewOpen, setPreviewOpen] = useState(false);

  const previewChanges = useMemo(() => {
    if (!existingRule) return [];
    return previewRuleBatch([existingRule], transactions);
  }, [existingRule, transactions]);

  if (!isNew && !existingRule) {
    return (
      <Screen title="Rule not found" back="Rules" backTo="/settings/rules" large={false}>
        <Empty
          title="This rule is gone"
          body="It may have been deleted."
          action={
            <Button variant="tinted" onClick={goBack}>
              Back to rules
            </Button>
          }
        />
      </Screen>
    );
  }

  return (
    <Screen
      title={isNew ? 'New rule' : (existingRule?.name ?? 'Edit rule')}
      back="Rules"
      backTo="/settings/rules"
      large={false}
      trailing={
        existingRule ? (
          <button type="button" onClick={() => setPreviewOpen(true)} className="pressable flex h-11 items-center gap-1 rounded-full px-3 text-body font-medium text-tint">
            <Eye size={17} aria-hidden />
            Preview
            {previewChanges.length > 0 ? <span className="num">({previewChanges.length})</span> : null}
          </button>
        ) : undefined
      }
    >
      <RuleEditorForm key={existingRule?.id ?? 'new'} initialRule={existingRule ?? null} onSaved={goBack} onDeleted={goBack} />

      {existingRule ? (
        <ApplyPreview open={previewOpen} onClose={() => setPreviewOpen(false)} title={`Preview "${existingRule.name}"`} changes={previewChanges} />
      ) : null}
    </Screen>
  );
}

export default RuleScreen;
