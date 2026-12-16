import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppShell } from './AppShell';
import { Stepper } from './Stepper';
import { Alert } from './Alert';
import { Backdrop } from './Backdrop';
import { Button } from './Button';
import { Modal } from './Modal';
import { ProductImage } from './ProductImage';
import { Spinner } from './Spinner';
import { addItem, closeCart } from '../../store/cartSlice';
import { aProduct, makeTestStore, renderWithStore } from '../../../test/utils';

describe('Spinner', () => {
  it('expone role=status con etiqueta accesible', () => {
    render(<Spinner label="Cargando datos" />);
    expect(screen.getByRole('status', { name: 'Cargando datos' })).toBeInTheDocument();
  });

  it('usa etiqueta por defecto', () => {
    render(<Spinner />);
    expect(screen.getByRole('status', { name: 'Cargando' })).toBeInTheDocument();
  });
});

describe('Button', () => {
  it('es type=button por defecto y dispara onClick', async () => {
    const onClick = jest.fn();
    render(<Button onClick={onClick}>Pagar</Button>);
    const button = screen.getByRole('button', { name: 'Pagar' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('bg-primary');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('en estado loading se deshabilita, marca aria-busy y muestra spinner', () => {
    render(
      <Button variant="accent" fullWidth loading>
        Procesando
      </Button>,
    );
    const button = screen.getByRole('button', { name: /Procesando/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveClass('bg-accent', 'w-full');
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('soporta variantes secondary, ghost y type submit', () => {
    const { rerender } = render(
      <Button variant="secondary" type="submit">
        Enviar
      </Button>,
    );
    expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
    expect(screen.getByRole('button')).toHaveClass('border-primary');
    rerender(<Button variant="ghost">Cancelar</Button>);
    expect(screen.getByRole('button')).toHaveClass('bg-transparent');
  });
});

describe('Alert', () => {
  it('usa role=alert para errores y muestra detalle e hijos', () => {
    render(
      <Alert variant="error" title="Falló" detail="Detalle">
        <button type="button">Reintentar</button>
      </Alert>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Falló');
    expect(screen.getByText('Detalle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it.each(['info', 'success', 'warning'] as const)('variante %s usa role=status', (variant) => {
    render(<Alert variant={variant} title="Título" />);
    expect(screen.getByRole('status')).toHaveTextContent('Título');
  });

  it('usa variante error por defecto', () => {
    render(<Alert title="Sin detalle" />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('Modal', () => {
  it('renderiza un diálogo accesible con título y foco inicial', () => {
    render(
      <Modal title="Pagar con tarjeta" onClose={jest.fn()}>
        <p>Contenido</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Pagar con tarjeta' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveFocus();
    expect(screen.getByText('Contenido')).toBeInTheDocument();
  });

  it('cierra con Escape y con el botón Cerrar', async () => {
    const onClose = jest.fn();
    render(
      <Modal title="Título" onClose={onClose}>
        <p>x</p>
      </Modal>,
    );
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('no cierra con Escape ni con el botón si closeDisabled', async () => {
    const onClose = jest.fn();
    render(
      <Modal title="Título" onClose={onClose} closeDisabled>
        <p>x</p>
      </Modal>,
    );
    await userEvent.keyboard('{Escape}');
    const closeButton = screen.getByRole('button', { name: 'Cerrar' });
    expect(closeButton).toBeDisabled();
    await userEvent.click(closeButton);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignora otras teclas', async () => {
    const onClose = jest.fn();
    render(
      <Modal title="Título" onClose={onClose}>
        <p>x</p>
      </Modal>,
    );
    await userEvent.keyboard('{Enter}');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Backdrop', () => {
  it('expone alertdialog modal con etiqueta y contenido', () => {
    render(
      <Backdrop title="Procesando pago">
        <p>Espera</p>
      </Backdrop>,
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Procesando pago' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('Espera');
  });
});

describe('ProductImage', () => {
  it('muestra el fallback cuando no hay imagen', () => {
    render(<ProductImage src={null} alt="Producto" />);
    expect(screen.getByTestId('product-image-fallback')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Producto' })).toBeInTheDocument();
  });

  it('renderiza la imagen con dimensiones explícitas y lazy por defecto', () => {
    render(<ProductImage src="/products/a.svg" alt="Producto" />);
    const img = screen.getByRole('img', { name: 'Producto' });
    expect(img).toHaveAttribute('width', '640');
    expect(img).toHaveAttribute('height', '400');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveClass('aspect-[16/10]');
  });

  it('usa loading=eager cuando está en pantalla y cae al fallback si falla la carga', () => {
    render(<ProductImage src="/products/roto.svg" alt="Roto" eager />);
    const img = screen.getByRole('img', { name: 'Roto' });
    expect(img).toHaveAttribute('loading', 'eager');
    fireEvent.error(img);
    expect(screen.getByTestId('product-image-fallback')).toBeInTheDocument();
  });
});

describe('AppShell', () => {
  it('muestra cabecera con enlace al inicio, tabs, carrito vacío, contenido y pie', () => {
    renderWithStore(
      <AppShell>
        <p>Contenido principal</p>
      </AppShell>,
      { route: '/' },
    );
    expect(screen.getByRole('link', { name: 'Checkout seguro — Inicio' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(screen.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('href', '/products');
    expect(screen.getByRole('button', { name: 'Abrir carrito, vacío' })).toBeInTheDocument();
    expect(screen.getByText('Contenido principal')).toBeInTheDocument();
    expect(screen.getByText(/No almacenamos los datos de tu tarjeta/)).toBeInTheDocument();
  });

  it('muestra el contador del carrito y lo abre al pulsar', async () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: aProduct() as never, quantity: 2 }));
    store.dispatch(closeCart());
    renderWithStore(
      <AppShell>
        <p>x</p>
      </AppShell>,
      { store, route: '/products' },
    );
    expect(screen.getByTestId('cart-count')).toHaveTextContent('2');
    const button = screen.getByRole('button', { name: 'Abrir carrito, 2 unidades' });
    expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(button);
    expect(store.getState().cart.isOpen).toBe(true);
  });

  it('usa el singular cuando hay una sola unidad', () => {
    const store = makeTestStore();
    store.dispatch(addItem({ product: aProduct() as never }));
    store.dispatch(closeCart());
    renderWithStore(
      <AppShell>
        <p>x</p>
      </AppShell>,
      { store },
    );
    expect(screen.getByRole('button', { name: 'Abrir carrito, 1 unidad' })).toBeInTheDocument();
  });
});

describe('Stepper', () => {
  const steps = [
    { id: 'contact', label: 'Contacto' },
    { id: 'delivery', label: 'Entrega' },
    { id: 'payment', label: 'Pago' },
  ];

  it('marca el paso actual con aria-current y muestra Paso X de N en móvil', () => {
    render(<Stepper steps={steps} current={2} />);
    const nav = screen.getByRole('navigation', { name: 'Progreso del checkout' });
    const items = within(nav).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Paso 2 de 3 · Entrega')).toBeInTheDocument();
    expect(screen.getByText('(completado)')).toBeInTheDocument();
    expect(screen.getByText('(paso actual)')).toBeInTheDocument();
    expect(screen.getByText('(pendiente)')).toBeInTheDocument();
  });

  it('tolera un índice actual fuera de rango', () => {
    render(<Stepper steps={steps} current={9} />);
    expect(screen.getByText('Paso 9 de 3')).toBeInTheDocument();
  });
});
