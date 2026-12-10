import { Navigate, Route, Routes } from 'react-router-dom'
import { LoginPage } from './pages/auth/LoginPage'
import { RegisterPage } from './pages/auth/RegisterPage'
import { VerifyOtpPage } from './pages/auth/VerifyOtpPage'
import { RegistrationSuccessPage } from './pages/auth/RegistrationSuccessPage'
import { WorkspacePage } from './pages/workspace/WorkspacePage'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/verify-otp" element={<VerifyOtpPage />} />
      <Route path="/register-success" element={<RegistrationSuccessPage />} />
      <Route path="/workspace" element={<WorkspacePage />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}
