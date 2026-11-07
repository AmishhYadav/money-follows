import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Screen, Empty } from '@/ui/Screen';
import { Button } from '@/ui/Button';
import { useRule, useTransactions } from '@/data/hooks';
import { previewRuleBatch } from '@core/rules';
import { RuleEditorForm } from './RuleSheet';
import { ApplyPreview } from './ApplyPreview';

export function RuleScreen() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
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
      <Screen title="Rule not found" back>
        <Empty
          title="This rule does not exist"
          body="It may have been deleted."
          action={
            <Button variant="secondary" size="sm" onClick={() => nav('/rules')}>
              Back to rules
            </Button>
          }
        />
      </Screen>
    );
  }

  return (
    <Screen
      title={isNew ? 'New rule' : existingRule?.name ?? 'Edit rule'}
      subtitle="Conditions and actions"
      back
      actions={
        existingRule ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setPreviewOpen(true)}
          >
            Preview ({previewChanges.length})
          </Button>
        ) : undefined
      }
    >
      <RuleEditorForm
        initialRule={existingRule ?? null}
        onCancel={() => nav('/rules')}
        onSaved={() => nav('/rules')}
        onDeleted={() => nav('/rules')}
      />

      {existingRule && (
        <ApplyPreview
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          title={`Preview "${existingRule.name}"`}
          changes={previewChanges}
        />
      )}
    </Screen>
  );
}

export default RuleScreen;
