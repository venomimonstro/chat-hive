import { LoginForm } from './LoginForm';
import { ChatIcon } from '../../components/ChatIcon';

export default function LoginPage() {
  return <main className="loginCanvas">
    <div className="loginPanel">
      <div className="loginLogo"><ChatIcon name="chat"/></div>
      <LoginForm />
    </div>
  </main>;
}
