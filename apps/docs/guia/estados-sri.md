# Estados del SRI y preguntas frecuentes

Cada comprobante muestra su estado con una etiqueta, y su página explica, bajo el título, qué significa. El **Historial** de la página del comprobante muestra cada paso y, si el SRI lo rechazó, su mensaje.

## Los estados

| Estado | Qué significa | Qué hacer |
|---|---|---|
| **Firmado** | Firmado con tu firma electrónica y en cola para enviarlo al SRI. | Nada: sale en segundos. |
| **Enviando** | Se está enviando al SRI. | Nada. |
| **Recibido por el SRI** | El SRI lo recibió y está por autorizarlo. Suele tardar segundos; puede tardar hasta 24 horas. | Nada: Comprobify sigue consultando y te avisa si pasan 24 horas sin respuesta. |
| **Autorizado** | Autorizado por el SRI. Ya tiene validez tributaria. | Nada. El comprador recibe el RIDE y el XML por correo. |
| **Devuelto** | El SRI lo devolvió por un error en sus datos. | **Corregir** y volver a enviarlo, con el mismo número. |
| **No autorizado** | El SRI lo recibió pero no lo autorizó. | **Corregir** y volver a enviarlo, con el mismo número. |
| **Sin enviar** | No se pudo enviar al SRI, por lo general porque el SRI no respondía. | Nada: se reintenta solo hasta el final del día de emisión, y al día siguiente se re-emite solo. |
| **Anulado** | Anulado en el SRI. | Nada. Ver [Anular una factura](otros-comprobantes#anular-una-factura). |

Los comprobantes que aún no tienen una respuesta final están en **Comprobantes** → **Pendientes**.

## Corregir un comprobante devuelto o no autorizado

1. Abre el comprobante y lee en el **Historial** el mensaje del SRI: dice qué dato está mal.
2. Pulsa **Corregir**. Se abre el formulario con los datos del comprobante.
3. Corrige lo que el SRI rechazó y pulsa **Corregir y enviar**.

Se firma de nuevo y se envía con **el mismo número**: un comprobante corregido no crea un número nuevo ni deja huecos en tu numeración. Si ya pasó su día de emisión, toma la fecha de hoy y una clave de acceso nueva.

## Cuando el SRI no responde

Si el SRI no responde al enviar, el comprobante queda **Sin enviar** y Comprobify lo reintenta solo: varias veces en los primeros minutos y luego cada hora, hasta el final del día.

Si al día siguiente el SRI todavía no lo tiene, Comprobify lo **re-emite** solo: con la fecha de ese día, una clave de acceso nueva y el mismo número. El SRI exige que la fecha de emisión sea la del día en que se envía, por eso cambia la fecha.

Dos casos esperan a que tú decidas, con el botón **Re-emitir**, que te muestra la fecha nueva antes de confirmar:

- Un comprobante de fin de mes: re-emitirlo lo pasaría al mes siguiente, y eso afecta tu declaración.
- Un comprobante de hace más de un día.

Antes de re-emitir, Comprobify consulta al SRI por si ya lo tiene, para no enviarlo dos veces.

## Preguntas frecuentes

### ¿Puedo borrar una factura?

No. Una factura emitida no se elimina. Si el SRI la rechazó, **corrígela**. Si ya está autorizada y no debía existir, **anúlala** en SRI en línea y márcala como anulada; si el valor estaba mal, emite una **nota de crédito**.

### ¿Puedo cambiar la fecha de emisión?

No. El SRI exige la fecha del día en que se envía el comprobante.

### Mi factura lleva días en "Recibido por el SRI"

El SRI puede tardar hasta 24 horas en autorizar. Pasado ese tiempo, Comprobify te avisa y sigue consultando sin límite. No la vuelvas a emitir: el SRI ya la tiene, y una factura nueva sería una venta duplicada.

### El cliente no recibió el correo

Revisa en la página del comprobante el correo del comprador. Si estaba mal, corrígelo en **Clientes** y pulsa **Reenviar al comprador**. Pídele también que revise su carpeta de correo no deseado.

### ¿Por qué el RIDE dice PRUEBAS?

Porque lo emitiste en la copia de **Pruebas** de tu empresa: no tiene validez tributaria. Cambia a **Producción** en el selector de empresa para facturar de verdad. Ver [Pasar a producción](produccion).

### Me equivoqué en un valor de una factura autorizada

Emite una [nota de crédito](otros-comprobantes#notas-de-credito) por la diferencia, o anula la factura y emite una nueva si aún estás dentro del plazo de anulación.

### ¿Las facturas de prueba cuentan en mi cupo?

No. Solo cuentan los comprobantes de **Producción**.
