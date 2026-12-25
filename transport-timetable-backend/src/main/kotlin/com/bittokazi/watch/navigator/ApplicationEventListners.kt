package com.bittokazi.watch.navigator

import com.bittokazi.watch.navigator.app.config.AppInfo
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStarted
import io.ktor.server.plugins.di.dependencies

fun Application.applicationEventListeners() {
    val appInfo: AppInfo by dependencies

    monitor.subscribe(ApplicationStarted) { application ->

        application.environment.log.info(
            "[INFO] Transport Timetable Service version: ${appInfo.version} [\uD83D\uDD16]",
        )

        application.environment.log.info(
            "[INFO] Application started successfully [\uD83D\uDE80]",
        )
    }
}
