package com.bittokazi.watch.navigator.app.cpanel.controllers

import com.github.mustachejava.DefaultMustacheFactory
import com.github.mustachejava.MustacheFactory
import io.ktor.http.ContentType
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.http.content.staticFiles
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.head
import io.ktor.server.routing.routing
import org.slf4j.Logger
import org.slf4j.LoggerFactory
import java.io.File
import java.io.StringWriter

fun Application.cpanelRoutes() {
    val log: Logger = LoggerFactory.getLogger(javaClass)

    val templateCustomizerFactory = DefaultMustacheFactory(
        File("/static"),
    )

    routing {
        staticFiles("/app-static", File("/static/cpanel"))
    }

    routing {
        head("/app") {
            respondCpanelTemplate(
                templateCustomizerFactory,
                call,
                "cpanel.hbs",
                mapOf<String, Any>(),
            )
        }
        get("/app") {
            respondCpanelTemplate(
                templateCustomizerFactory,
                call,
                "cpanel.hbs",
                mapOf<String, Any>(),
            )
        }
        get("/app/") {
            respondCpanelTemplate(
                templateCustomizerFactory,
                call,
                "cpanel.hbs",
                mapOf<String, Any>(),
            )
        }
        get("/app/{...}") {
            respondCpanelTemplate(
                templateCustomizerFactory,
                call,
                "cpanel.hbs",
                mapOf<String, Any>(),
            )
        }
    }

    log.info("[cpanelRoutes] -> Routes configured.")
}

private suspend fun respondCpanelTemplate(
    factory: MustacheFactory,
    call: ApplicationCall,
    template: String,
    model: Any,
) {
    val html =
        StringWriter().also {
            factory.compile(template)
                .execute(it, model)
                .flush()
        }.toString()

    call.respondText(html, ContentType.Text.Html)
}
