# Facturación masiva

La facturación masiva es un módulo de tu plan. Emite muchas facturas de una vez, desde pedidos de venta o desde un archivo CSV, y sigue cada una hasta que el SRI la autoriza.

## Desde pedidos de venta

1. En **Facturación masiva**, pulsa **Nueva facturación masiva**.
2. Elige el **Punto de emisión** y la forma de pago. La lista muestra los pedidos confirmados del almacén de ese punto: un lote no mezcla almacenes, así que los pedidos de otro establecimiento van en otro lote.
3. Marca los pedidos y pulsa **Facturar**. Confírmalo.

## Desde un archivo CSV

Cada fila del archivo es una **línea** de factura; las filas con la misma **referencia** forman una sola factura.

| Columna | Qué es |
|---|---|
| `referencia` | Una etiqueta que eliges, como `X-1`. Las filas con la misma son las líneas de una factura. |
| `cliente` | La cédula o el RUC de un cliente que ya tienes. Vacío es consumidor final. |
| `producto` | El código del producto, como en **Productos**. |
| `cantidad` | Cuántos. |
| `precio` | El precio unitario sin IVA. Vacío toma el precio del producto. |
| `descuento` | Un descuento, o vacío. |

1. En **Facturación masiva**, pulsa **Importar CSV** y luego **Descargar plantilla**.
2. Llena el archivo y guárdalo como **CSV UTF-8**.
3. Elige el punto de emisión y la forma de pago, adjunta el archivo y pulsa **Revisar y facturar**.

Si una fila tiene un problema, no empieza nada: Comprobify te dice qué línea revisar. Corrige el archivo y vuelve a adjuntarlo.

## Seguir un lote

La página del lote muestra cada factura mientras se emite y el SRI la autoriza, en vivo. El lote está **En proceso** hasta que todas tienen respuesta, y entonces queda **Terminada**. Puedes cerrar la página: el lote sigue, y cuando termina te llega un aviso en la campana.

Si alguna no se pudo facturar, el lote la muestra con su problema. Corrígelo (por ejemplo, las existencias) y pulsa **Reintentar los … con error**: vuelven a la cola. Una factura que el SRI rechazó no se reintenta así: se [corrige](estados-sri#corregir-un-comprobante-devuelto-o-no-autorizado) como cualquier otra.

Un lote grande toma su tiempo: las facturas se envían al SRI de a poco para no saturarlo, y las facturas que emites a mano mientras tanto no esperan al lote.
