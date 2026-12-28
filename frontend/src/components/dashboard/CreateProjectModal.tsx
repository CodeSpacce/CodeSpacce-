import { FolderPlus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { validateCreateProjectInput } from '../../services/dashboardService';
import type {
  CreateProjectErrors,
  CreateProjectInput,
  DashboardProject,
} from '../../types/dashboard';
import type { LanguageId } from '../../types/workspace';
import { LANGUAGES } from '../../utils/languages';
import { Button, Dropdown, Input, Modal } from '../ui';

interface CreateProjectModalProps {
  open: boolean;
  existingProjects: ReadonlyArray<DashboardProject>;
  isSubmitting?: boolean;
  onClose: () => void;
  onCreate: (input: CreateProjectInput) => Promise<void> | void;
}

export default function CreateProjectModal({
  open,
  existingProjects,
  isSubmitting = false,
  onClose,
  onCreate,
}: CreateProjectModalProps) {
  const [name, setName] = useState('');
  const [languageId, setLanguageId] = useState<LanguageId>('cpp');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<CreateProjectErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setLanguageId('cpp');
    setDescription('');
    setErrors({});
    setSubmitError(null);
  }, [open]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    const payload: CreateProjectInput = {
      name,
      languageId,
      description,
    };

    const nextErrors = validateCreateProjectInput(payload, existingProjects);
    if (nextErrors.name || nextErrors.description) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSubmitError(null);
    try {
      await onCreate(payload);
      onClose();
    } catch (error) {
      // Parent handler already notifies the user; keep the modal open and surface error inline.
      setSubmitError(
        error instanceof Error ? error.message : 'Unable to create project. Please try again.'
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create New Project"
      description="Configure a starter workspace in your chosen programming language."
      size="md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
        <Input
          label="Project Name"
          name="projectName"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
          }}
          placeholder="e.g. Graph Traversal Visualizer"
          error={errors.name}
          autoFocus
        />

        <Dropdown<LanguageId>
          label="Primary Language"
          value={languageId}
          onChange={setLanguageId}
          options={LANGUAGES.map((lang) => ({
            value: lang.id,
            label: lang.name,
            description: `${lang.defaultFileName} • ${lang.defaultCompiler}`,
          }))}
        />

        <Input
          label="Description (optional)"
          name="projectDescription"
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            if (errors.description) setErrors((prev) => ({ ...prev, description: undefined }));
          }}
          placeholder="Short summary of what you are building..."
          error={errors.description}
          helperText="Up to 160 characters."
        />

        {submitError ? (
          <p
            role="alert"
            className="rounded-xl border border-[var(--cs-coral)]/40 bg-[var(--cs-coral)]/12 px-3 py-2 text-xs text-[var(--cs-coral-text)]"
          >
            {submitError}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--cs-border)] pt-4">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={isSubmitting}
            loadingText="Creating..."
            leftIcon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
          >
            Create Project
          </Button>
        </div>
      </form>
    </Modal>
  );
}
