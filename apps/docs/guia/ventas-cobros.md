# Ventas y cobros

Los pedidos de venta y los cobros son parte del módulo **Ventas** de tu plan.

## Pedidos de venta

Un pedido de venta registra lo que un cliente te pidió antes de facturarlo. Sirve cuando entregas por partes o cuando quieres apartar mercadería para un cliente.

1. En **Pedidos de venta**, pulsa **Nuevo pedido**: el cliente, el almacén del que saldrá la mercadería y las líneas. Pulsa **Guardar borrador**.
2. Pulsa **Confirmar pedido**. La mercadería queda **reservada** en ese almacén: ya no está disponible para otros pedidos o facturas.

Si el cliente desiste, **Anular pedido** libera la reserva.

### Facturar un pedido

Abre el pedido y factúralo: el formulario trae sus líneas. Puedes facturar todo o solo una parte, por ejemplo lo que entregas hoy.

- Solo se ofrecen los puntos de emisión del establecimiento del almacén del pedido.
- El pedido pasa a **Parcialmente facturado** y, cuando está todo facturado, a **Facturado**, y la reserva se libera.
- Cada factura enlaza a su pedido.

Para facturar muchos pedidos de una vez, usa la [facturación masiva](facturacion-masiva).

## Cobros

Un **cobro** es dinero que de verdad recibiste por una factura. No es lo mismo que la forma de pago de la factura, que es lo que declaras al SRI: un cobro lo registras tú cuando el dinero llega.

En la página de la factura, la tarjeta **Cobros** muestra el total, lo cobrado y el **Saldo**.

1. Pulsa **Registrar cobro**: el valor, la fecha, el método (por ejemplo transferencia o efectivo) y una referencia si la tienes.
2. La factura pasa a **Cobro parcial** o, cuando el saldo llega a cero, a **Cobrada**.

No puedes cobrar más del saldo ni con una fecha futura. Si registraste un cobro por error, **anúlalo** con un motivo: queda en la lista tachado y el saldo vuelve a subir.

## Cuentas por cobrar

**Cuentas por cobrar** muestra lo que te deben hoy:

- Un resumen por antigüedad: **Por vencer**, **1 a 30 días**, **31 a 60 días**, **61 a 90 días** y **Más de 90 días**, con cuántas facturas y cuánto en cada grupo.
- La lista de facturas con saldo, las más atrasadas primero, con su vencimiento, días de atraso, total y saldo.
- El **Total por cobrar**.

Una factura vence en su fecha de emisión más el plazo más largo de sus formas de pago; sin plazo, vence el mismo día. Las notas de crédito y los cobros bajan su saldo, y una factura sin saldo sale de la lista. **Descargar CSV** baja el reporte para Excel.
