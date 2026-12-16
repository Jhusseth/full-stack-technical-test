export interface ProductProps {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  stock: number;
  version: number;
}

/** Entidad de dominio pura: sin NestJS, sin Prisma. */
export class Product {
  private constructor(private readonly props: ProductProps) {}

  static fromPersistence(props: ProductProps): Product {
    if (!Number.isInteger(props.priceCents) || props.priceCents <= 0) {
      throw new Error('El precio del producto debe ser un entero positivo en centavos');
    }
    if (!Number.isInteger(props.stock) || props.stock < 0) {
      throw new Error('El stock del producto no puede ser negativo');
    }
    return new Product({ ...props });
  }

  get id(): string {
    return this.props.id;
  }
  get sku(): string {
    return this.props.sku;
  }
  get name(): string {
    return this.props.name;
  }
  get description(): string | null {
    return this.props.description;
  }
  get imageUrl(): string | null {
    return this.props.imageUrl;
  }
  get priceCents(): number {
    return this.props.priceCents;
  }
  get stock(): number {
    return this.props.stock;
  }
  get version(): number {
    return this.props.version;
  }

  hasStock(quantity: number): boolean {
    return Number.isInteger(quantity) && quantity > 0 && this.props.stock >= quantity;
  }

  toProps(): ProductProps {
    return { ...this.props };
  }
}
