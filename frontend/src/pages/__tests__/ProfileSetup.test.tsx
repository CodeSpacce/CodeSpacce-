import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../types/auth';

const mockAuthState = vi.hoisted(() => ({
  user: null as AuthUser | null,
  updateLocalUserProfile: vi.fn(),
  applyBackendUserProfile: vi.fn(),
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../../components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../components/ui')>('../../components/ui');
  return {
    ...actual,
    useToast: () => ({ notify: vi.fn() }),
  };
});

import ProfileSetup from '../ProfileSetup';

describe('ProfileSetup BUG-0042 async hydration', () => {
  beforeEach(() => {
    mockAuthState.user = null;
    vi.clearAllMocks();
  });

  it('hydrates fullName and profileImage when user resolves after mount without overwriting manual edits', () => {
    const { rerender } = render(
      <MemoryRouter>
        <ProfileSetup />
      </MemoryRouter>
    );

    const nameInput = screen.getByLabelText(/display name/i) as HTMLInputElement;
    const avatarInput = screen.getByLabelText(/profile image url/i) as HTMLInputElement;
    expect(nameInput.value).toBe('');
    expect(avatarInput.value).toBe('');

    mockAuthState.user = {
      id: 42,
      fullName: 'Hydrated User',
      email: 'hydrated@example.com',
      profileImage: 'https://example.com/avatar.png',
      authProvider: 'google',
      source: 'backend',
    };

    rerender(
      <MemoryRouter>
        <ProfileSetup />
      </MemoryRouter>
    );

    expect(nameInput.value).toBe('Hydrated User');
    expect(avatarInput.value).toBe('https://example.com/avatar.png');

    fireEvent.change(nameInput, { target: { value: 'Custom Edited Name' } });
    mockAuthState.user = {
      ...mockAuthState.user,
      fullName: 'Different Server Name',
    };

    rerender(
      <MemoryRouter>
        <ProfileSetup />
      </MemoryRouter>
    );

    expect(nameInput.value).toBe('Custom Edited Name');
  });
});
