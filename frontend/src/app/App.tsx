import { Navigate, Route, Routes } from 'react-router-dom';
import { CartDrawer } from '../features/cart/CartDrawer';
import { LandingPage } from '../features/landing/LandingPage';
import { ProductsPage } from '../features/products/ProductsPage';
import { ResultPage } from '../features/result/ResultPage';
import { AppShell } from '../shared/ui/AppShell';
import { CheckoutModalHost } from './CheckoutModalHost';
import { CheckoutRecovery } from './CheckoutRecovery';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/products" element={<ProductsPage />} />
      <Route path="/checkout/result" element={<ResultPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <AppShell>
      <CheckoutRecovery />
      <AppRoutes />
      <CheckoutModalHost />
      <CartDrawer />
    </AppShell>
  );
}
