# Inventario

El inventario es un módulo de tu plan. Lleva las existencias de los productos que tienen **Controla inventario**, por almacén: cada [establecimiento](empresa#establecimientos-y-puntos-de-emision) tiene el suyo.

## Cómo se mueven las existencias

No hace falta registrar las ventas y compras dos veces: las existencias se mueven solas con lo que haces en Comprobify.

| Lo que haces | Qué pasa con las existencias |
|---|---|
| Emites una factura | Quedan reservadas en el almacén del establecimiento del punto de emisión, y salen cuando el SRI la autoriza. Si el SRI la devuelve, siguen reservadas hasta que la corrijas. |
| Anulas una factura | Regresan. |
| Emites una nota de crédito con **Devolver los productos al inventario** | Regresan, cuando el SRI la autoriza. |
| Recibes una [orden de compra](compras) | Entran al almacén de la orden, a su costo. |
| Confirmas un [pedido de venta](ventas-cobros) | Quedan **reservadas**: siguen en el almacén pero ya no están disponibles para otro pedido. |

El **costo** de cada producto es su **costo promedio ponderado**: cada entrada a un costo distinto lo recalcula.

## Empezar: saldos iniciales

En **Inventario**, cada producto aparece con cero. Para cargar lo que ya tienes:

- Uno por uno: abre el producto, pulsa **Registrar saldo inicial** y escribe el almacén, la cantidad y el costo.
- Todos de una vez: **Importar saldos iniciales** con un archivo CSV de código, almacén, cantidad y costo. Descarga la plantilla primero.

Un saldo inicial se registra una vez por producto y almacén, antes de cualquier otro movimiento.

## Ajustes

Para una merma, un daño o una diferencia encontrada, abre el producto y pulsa **Ajustar existencias**: el almacén, si es una entrada o una salida, la cantidad y el motivo. No puedes sacar más de lo que hay en ese almacén, salvo que tu empresa [permita existencias negativas](empresa#inventario).

## Conteo físico

Después de contar tu bodega, **Importar un conteo** pone cada producto en la cantidad contada: Comprobify hace los ajustes necesarios, con el motivo que escribas, y deja sin cambios lo que ya coincidía. Descarga la plantilla primero.

## Movimientos y valoración

- La página de cada producto muestra sus existencias por almacén y cada **movimiento**: ventas, compras, ajustes, con su documento.
- La **valoración** muestra la cantidad, el costo promedio y el valor de cada producto por almacén, y el total. Con **Al día** la ves en una fecha pasada. Descárgala en CSV para tu contador.
