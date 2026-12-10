# Facturar

## Emitir una factura

En **Comprobantes**, pulsa **Nueva factura**.

1. **Emisión**: elige el **Punto de emisión** si tienes más de uno. La **Fecha de emisión** es siempre la de hoy: el SRI exige la fecha del día en que se envía.
2. **Cliente**: busca por nombre o identificación y pulsa Enter. Puedes corregir sus datos aquí mismo: se guardan en el cliente al emitir. En **Correos** puedes poner varios, separados por coma; todos reciben la factura.
   - Para vender sin datos del comprador, elige **Consumidor final**. El SRI pone un límite por factura a consumidor final; el formulario lo muestra.
3. **Detalle**: busca un producto por código o nombre y pulsa Enter. Ajusta la cantidad, el precio y el descuento. Enter en el descuento agrega otra línea. Si el producto no está en tu catálogo, escribe la descripción a mano.
4. **Forma de pago**: cómo te pagan, por ejemplo transferencia o tarjeta, con su valor, y un plazo si es a crédito. Con **Agregar forma de pago** repartes el total en varias; la primera toma **el resto del total**. El formulario te avisa si los pagos no cubren el total.
5. **Información adicional** (opcional): datos para el comprador que salen en el RIDE, como su número de orden de compra.
6. Revisa los **Totales** y pulsa **Emitir factura**. Confírmalo.

La factura se firma con tu firma electrónica y se envía al SRI en el momento. En unos segundos su estado pasa a **Autorizado**. Si tarda o el SRI la rechaza, revisa [Estados del SRI](estados-sri).

::: tip La forma de pago no es un cobro
La forma de pago es parte de la factura que va al SRI. El dinero que de verdad recibes se registra aparte, como un **cobro**: ver [Ventas y cobros](ventas-cobros#cobros).
:::

## Después de autorizada

En la página de la factura tienes:

- **Ver RIDE** y **Descargar RIDE**: la representación impresa del comprobante, en PDF, con el número de autorización y la clave de acceso.
- **Descargar XML**: el comprobante electrónico autorizado, el que tiene validez ante el SRI.
- El **Historial**: cada paso, desde que se firmó hasta que el SRI la autorizó.
- **Reenviar al comprador**: vuelve a enviarle el RIDE y el XML.

Al autorizarse, Comprobify envía al comprador el RIDE y el XML por correo, si tiene uno, a nombre de tu empresa. Sus respuestas llegan a tu [correo de contacto](empresa#datos-tributarios).

Desde la misma factura emites una [nota de crédito](otros-comprobantes#notas-de-credito) o una [guía de remisión](otros-comprobantes#guias-de-remision), la [anulas](otros-comprobantes#anular-una-factura) o [registras un cobro](ventas-cobros#cobros).

## Plantillas

Si facturas lo mismo cada mes, arma la factura una vez y pulsa **Guardar como plantilla**. Guarda el cliente, las líneas, los pagos y la información adicional. La próxima vez, **Cargar plantilla** llena el formulario y cambias lo que haga falta.

## Buscar comprobantes

**Comprobantes** lista todos tus comprobantes, del más reciente al más antiguo. Filtra por estado, tipo, punto de emisión y fechas, o busca por número o clave de acceso; la lista cambia mientras escribes. Pulsa un encabezado para ordenar por esa columna.

**Pendientes** reúne los comprobantes que aún no tienen una respuesta final del SRI: los que necesitan que los corrijas o re-emitas, y los que esperan al SRI.

## Facturar desde un pedido

Si usas pedidos de venta, factura desde el pedido: la factura toma sus líneas y puedes facturarlo por partes. Ver [Ventas y cobros](ventas-cobros).
