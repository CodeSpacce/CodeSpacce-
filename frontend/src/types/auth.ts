export interface RegistrationFormData {
  fullName: string;
  email: string;
  github?: string;
  password: string;
}

export interface VerifyOtpLocationState {
  email?: string;
  registration?: RegistrationFormData;
}

export interface RegisterLocationState {
  registration?: Partial<Omit<RegistrationFormData, 'password'>>;
}

export interface LoginErrors {
  email?: string;
  password?: string;
}

export interface RegisterErrors {
  fullName?: string;
  email?: string;
  github?: string;
  password?: string;
  confirmPassword?: string;
}

export interface OtpVerificationResult {
  valid: boolean;
  error?: string;
}
